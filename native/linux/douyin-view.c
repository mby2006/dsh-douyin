#define _GNU_SOURCE
#include <gtk/gtk.h>
#include <webkit/webkit.h>
#include <glib-unix.h>

#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <unistd.h>

#define HOME_URI "https://www.douyin.com/"
#define LINE_LIMIT 8192

typedef struct {
    GMainLoop *loop;
    GtkWindow *window;
    WebKitWebView *view;
    GtkWindow *popup;
    gboolean popup_ready;
    gboolean popup_parked;
    gboolean parked;
    gboolean main_was_muted;
    gboolean popup_was_muted;
    gboolean main_failed;
    gboolean closing;
    guint input_source;
    char line[LINE_LIMIT];
    size_t line_length;
    gboolean drop_line;
} Panel;

static void emit(const char *message)
{
    puts(message);
    fflush(stdout);
}

static int fatal(const char *code)
{
    printf("error %s\n", code);
    fflush(stdout);
    return 1;
}

/* Never unlink the lock file: overlapping contenders must lock the same inode. */
static int lock_profile(const char *directory, const char **error_code)
{
    g_autofree char *path = g_build_filename(directory, ".douyin-view.lock", NULL);
    int fd = open(path, O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0600);
    struct stat info;
    *error_code = "PROFILE_LOCK";
    if (fd < 0)
        return -1;
    if (fstat(fd, &info) == 0 && S_ISREG(info.st_mode) && info.st_uid == geteuid()) {
        if (flock(fd, LOCK_EX | LOCK_NB) == 0)
            return fd;
        if (errno == EWOULDBLOCK)
            *error_code = "PROFILE_IN_USE";
    }
    close(fd);
    return -1;
}

static gboolean allowed_uri(const char *uri)
{
    /* window.open() can open a blank document before assigning its HTTPS URL. */
    if (uri && strcmp(uri, "about:blank") == 0)
        return TRUE;
    g_autoptr(GUri) parsed = uri ? g_uri_parse(uri, G_URI_FLAGS_NONE, NULL) : NULL;
    const char *scheme = parsed ? g_uri_get_scheme(parsed) : NULL;
    if (!scheme || g_ascii_strcasecmp(scheme, "https") != 0 ||
        g_uri_get_userinfo(parsed) != NULL ||
        (g_uri_get_port(parsed) != -1 && g_uri_get_port(parsed) != 443))
        return FALSE;
    const char *host = g_uri_get_host(parsed);
    if (!host)
        return FALSE;
    g_autofree char *domain = g_ascii_strdown(host, -1);
    return strcmp(domain, "douyin.com") == 0 || g_str_has_suffix(domain, ".douyin.com");
}

static gboolean allowed_action(WebKitNavigationAction *action)
{
    WebKitURIRequest *request = webkit_navigation_action_get_request(action);
    return request && allowed_uri(webkit_uri_request_get_uri(request));
}

static gboolean decide_policy(WebKitWebView *view, WebKitPolicyDecision *decision,
                              WebKitPolicyDecisionType type, gpointer user_data)
{
    (void)view;
    (void)user_data;
    if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION ||
        type == WEBKIT_POLICY_DECISION_TYPE_NEW_WINDOW_ACTION) {
        /* This policy covers frame navigations, not media/CDN subresources. */
        WebKitNavigationAction *action = webkit_navigation_policy_decision_get_navigation_action(
            WEBKIT_NAVIGATION_POLICY_DECISION(decision));
        if (!allowed_action(action)) {
            webkit_policy_decision_ignore(decision);
            return TRUE;
        }
    } else if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) {
        WebKitResponsePolicyDecision *response = WEBKIT_RESPONSE_POLICY_DECISION(decision);
        if (webkit_response_policy_decision_is_main_frame_main_resource(response) &&
            (!allowed_uri(webkit_uri_request_get_uri(webkit_response_policy_decision_get_request(response))) ||
             !webkit_response_policy_decision_is_mime_type_supported(response))) {
            webkit_policy_decision_ignore(decision);
            return TRUE;
        }
    }
    return FALSE;
}

static gboolean deny_permission(WebKitWebView *view, WebKitPermissionRequest *request, gpointer data)
{
    (void)view;
    (void)data;
    webkit_permission_request_deny(request);
    return TRUE;
}

static gboolean deny_file_chooser(WebKitWebView *view, WebKitFileChooserRequest *request, gpointer data)
{
    (void)view;
    (void)data;
    webkit_file_chooser_request_cancel(request);
    return TRUE;
}

static void cancel_download(WebKitNetworkSession *session, WebKitDownload *download, gpointer data)
{
    (void)session;
    (void)data;
    webkit_download_cancel(download);
}

static void quit_panel(Panel *panel)
{
    panel->closing = TRUE;
    g_main_loop_quit(panel->loop);
}

static void destroy_popup(Panel *panel)
{
    if (!panel->popup)
        return;
    GtkWindow *window = panel->popup;
    panel->popup = NULL;
    panel->popup_ready = FALSE;
    panel->popup_parked = FALSE;
    gtk_window_destroy(window);
}

static WebKitWebView *popup_view(Panel *panel)
{
    return panel->popup ? WEBKIT_WEB_VIEW(gtk_window_get_child(panel->popup)) : NULL;
}

/* A new popup is hidden until WebKit signals ready-to-show, even when the
 * opener is already visible. Save its own preference once per hidden period. */
static void sync_popup_media(Panel *panel)
{
    WebKitWebView *view = popup_view(panel);
    gboolean parked = panel->parked || !panel->popup_ready;
    if (!view || panel->popup_parked == parked)
        return;
    panel->popup_parked = parked;
    if (parked)
        panel->popup_was_muted = webkit_web_view_get_is_muted(view);
    webkit_web_view_set_is_muted(view, parked || panel->popup_was_muted);
}

static gboolean popup_close_requested(GtkWindow *window, gpointer data)
{
    Panel *panel = data;
    if (window == panel->popup)
        destroy_popup(panel);
    return TRUE;
}

static void popup_close(WebKitWebView *view, gpointer data)
{
    Panel *panel = data;
    if (view == popup_view(panel))
        destroy_popup(panel);
}

static void popup_ready_to_show(WebKitWebView *view, gpointer data)
{
    Panel *panel = data;
    if (!panel->closing && view == popup_view(panel)) {
        panel->popup_ready = TRUE;
        if (!panel->parked && gtk_widget_get_visible(GTK_WIDGET(panel->window))) {
            gtk_window_present(panel->popup);
            sync_popup_media(panel);
        }
    }
}

static void connect_policies(WebKitWebView *view, Panel *panel)
{
    g_signal_connect(view, "decide-policy", G_CALLBACK(decide_policy), panel);
    g_signal_connect(view, "permission-request", G_CALLBACK(deny_permission), NULL);
    g_signal_connect(view, "run-file-chooser", G_CALLBACK(deny_file_chooser), NULL);
}

static GtkWidget *make_popup(WebKitWebView *opener, Panel *panel)
{
    /* A related view preserves window.opener and uses the opener's network session. */
    WebKitWebView *view = g_object_new(WEBKIT_TYPE_WEB_VIEW, "related-view", opener, NULL);
    panel->popup = GTK_WINDOW(gtk_window_new());
    gtk_window_set_title(panel->popup, "抖音登录");
    gtk_window_set_default_size(panel->popup, 680, 640);
    gtk_window_set_transient_for(panel->popup, panel->window);
    gtk_window_set_child(panel->popup, GTK_WIDGET(view));
    sync_popup_media(panel);
    g_signal_connect(panel->popup, "close-request", G_CALLBACK(popup_close_requested), panel);
    g_signal_connect(view, "close", G_CALLBACK(popup_close), panel);
    g_signal_connect(view, "ready-to-show", G_CALLBACK(popup_ready_to_show), panel);
    connect_policies(view, panel);
    /* GTK owns the sunk widget; return the additional reference required by create. */
    return GTK_WIDGET(g_object_ref(view));
}

static GtkWidget *create_popup(WebKitWebView *opener, WebKitNavigationAction *action, gpointer data)
{
    Panel *panel = data;
    if (panel->closing || panel->popup || !allowed_action(action))
        return NULL;
    return make_popup(opener, panel);
}

/* A repeated hide must not replace the saved user preference with our mute. */
static void park_media(Panel *panel, gboolean parked)
{
    if (panel->parked == parked)
        return;
    panel->parked = parked;
    if (parked)
        panel->main_was_muted = webkit_web_view_get_is_muted(panel->view);
    webkit_web_view_set_is_muted(panel->view, parked || panel->main_was_muted);
    sync_popup_media(panel);
}

static void hide_window(Panel *panel)
{
    park_media(panel, TRUE);
    if (panel->popup)
        gtk_widget_set_visible(GTK_WIDGET(panel->popup), FALSE);
    gtk_widget_set_visible(GTK_WIDGET(panel->window), FALSE);
    emit("visibility hidden");
}

static gboolean main_close_requested(GtkWindow *window, gpointer data)
{
    (void)window;
    hide_window(data);
    return TRUE;
}

static void main_load_changed(WebKitWebView *view, WebKitLoadEvent event, gpointer data)
{
    (void)view;
    Panel *panel = data;
    if (event == WEBKIT_LOAD_STARTED)
        panel->main_failed = FALSE;
    else if (event == WEBKIT_LOAD_FINISHED && !panel->main_failed && !panel->closing)
        emit("loaded");
}

static gboolean main_load_failed(WebKitWebView *view, WebKitLoadEvent event, const char *uri,
                                 GError *error, gpointer data)
{
    (void)view;
    (void)event;
    (void)uri;
    Panel *panel = data;
    /* WebKit emits LOAD_FINISHED after LOAD_FAILED, including cancelled loads. */
    panel->main_failed = TRUE;
    if (panel->closing || g_error_matches(error, WEBKIT_NETWORK_ERROR, WEBKIT_NETWORK_ERROR_CANCELLED))
        return TRUE;
    emit("load-error LOAD_FAILED");
    return TRUE; /* Do not substitute a synthetic load that could report success. */
}

static void web_process_terminated(WebKitWebView *view, WebKitWebProcessTerminationReason reason,
                                   gpointer data)
{
    (void)view;
    (void)reason;
    Panel *panel = data;
    panel->main_failed = TRUE;
    if (!panel->closing)
        emit("load-error WEB_PROCESS_TERMINATED");
}

static void command(Panel *panel)
{
    const char *line = panel->line;
    if (strcmp(line, "show") == 0) {
        gtk_window_present(panel->window);
        gboolean visible = gtk_widget_get_visible(GTK_WIDGET(panel->window));
        if (visible && panel->popup && panel->popup_ready)
            gtk_window_present(panel->popup);
        park_media(panel, !visible);
        emit(visible ? "visibility shown" : "visibility hidden");
    } else if (strcmp(line, "hide") == 0) {
        hide_window(panel);
    } else if (strcmp(line, "reload") == 0) {
        if (webkit_web_view_get_uri(panel->view))
            webkit_web_view_reload(panel->view);
        else
            webkit_web_view_load_uri(panel->view, HOME_URI);
    } else if (strcmp(line, "close") == 0) {
        quit_panel(panel);
    }
}

static gboolean read_commands(gint fd, GIOCondition condition, gpointer data)
{
    Panel *panel = data;
    char buffer[4096];
    ssize_t bytes = condition & G_IO_NVAL ? 0 : read(fd, buffer, sizeof(buffer));
    if (bytes < 0 && (errno == EINTR || errno == EAGAIN))
        return G_SOURCE_CONTINUE;
    for (ssize_t i = 0; i < bytes && !panel->closing; i++) {
        char ch = buffer[i];
        if (ch == '\n') {
            if (!panel->drop_line) {
                if (panel->line_length && panel->line[panel->line_length - 1] == '\r')
                    panel->line_length--;
                panel->line[panel->line_length] = '\0';
                command(panel);
            }
            panel->line_length = 0;
            panel->drop_line = FALSE;
        } else if (ch == '\0' || panel->line_length == sizeof(panel->line) - 1) {
            panel->drop_line = TRUE;
        } else if (!panel->drop_line) {
            panel->line[panel->line_length++] = ch;
        }
    }
    if (bytes <= 0 || panel->closing) {
        quit_panel(panel);
        panel->input_source = 0;
        return G_SOURCE_REMOVE;
    }
    return G_SOURCE_CONTINUE;
}

int main(int argc, char **argv)
{
    signal(SIGPIPE, SIG_IGN);
    umask(0077);
    if (argc != 3 || !g_path_is_absolute(argv[1]) || !g_path_is_absolute(argv[2]))
        return fatal("INVALID_ARGUMENTS");
    if (!gtk_init_check())
        return fatal("NO_DISPLAY");
    if (g_mkdir_with_parents(argv[1], 0700) < 0 || g_mkdir_with_parents(argv[2], 0700) < 0)
        return fatal("PROFILE_DIRECTORY");
    const char *lock_error;
    int lock_fd = lock_profile(argv[1], &lock_error);
    if (lock_fd < 0)
        return fatal(lock_error);

    WebKitNetworkSession *session = webkit_network_session_new(argv[1], argv[2]);
    g_autofree char *cookie_path = g_build_filename(argv[1], "cookies.sqlite", NULL);
    /* A persistent website-data manager alone does not persist non-session cookies. */
    webkit_cookie_manager_set_persistent_storage(webkit_network_session_get_cookie_manager(session),
                                                 cookie_path, WEBKIT_COOKIE_PERSISTENT_STORAGE_SQLITE);
    g_signal_connect(session, "download-started", G_CALLBACK(cancel_download), NULL);
    Panel panel = {0};
    panel.loop = g_main_loop_new(NULL, FALSE);
    panel.window = GTK_WINDOW(gtk_window_new());
    panel.view = g_object_new(WEBKIT_TYPE_WEB_VIEW, "network-session", session, NULL);
    gtk_window_set_title(panel.window, "抖音");
    gtk_window_set_default_size(panel.window, 1000, 760);
    gtk_window_set_child(panel.window, GTK_WIDGET(panel.view));
    g_signal_connect(panel.window, "close-request", G_CALLBACK(main_close_requested), &panel);
    g_signal_connect(panel.view, "create", G_CALLBACK(create_popup), &panel);
    g_signal_connect(panel.view, "load-changed", G_CALLBACK(main_load_changed), &panel);
    g_signal_connect(panel.view, "load-failed", G_CALLBACK(main_load_failed), &panel);
    g_signal_connect(panel.view, "web-process-terminated", G_CALLBACK(web_process_terminated), &panel);
    connect_policies(panel.view, &panel);

    panel.input_source = g_unix_fd_add(STDIN_FILENO, G_IO_IN | G_IO_HUP | G_IO_ERR | G_IO_NVAL,
                                       read_commands, &panel);
    /* Home can start loading before the first show command arrives. */
    park_media(&panel, TRUE);
    emit("ready");
    webkit_web_view_load_uri(panel.view, HOME_URI);
    g_main_loop_run(panel.loop);

    if (panel.input_source)
        g_source_remove(panel.input_source);
    destroy_popup(&panel);
    gtk_window_destroy(panel.window);
    g_object_unref(session);
    g_main_loop_unref(panel.loop);
    emit("closed");
    close(lock_fd);
    return 0;
}
