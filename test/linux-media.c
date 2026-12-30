// Exercise the production parking code with real WebKitGTK views, offline.
#define main douyin_application_main
#include "../native/linux/douyin-view.c"
#undef main

static void show(Panel *panel)
{
    strcpy(panel->line, "show");
    command(panel);
    g_assert_true(gtk_widget_get_visible(GTK_WIDGET(panel->window)));
}

int main(void)
{
    gtk_init();
    Panel panel = {0};
    panel.window = GTK_WINDOW(gtk_window_new());
    panel.view = WEBKIT_WEB_VIEW(webkit_web_view_new());
    gtk_window_set_child(panel.window, GTK_WIDGET(panel.view));
    park_media(&panel, TRUE);
    g_assert_true(webkit_web_view_get_is_muted(panel.view));
    WebKitWebView *old = WEBKIT_WEB_VIEW(make_popup(panel.view, &panel));
    g_assert_true(webkit_web_view_get_is_muted(old));
    popup_ready_to_show(old, &panel);
    g_assert_false(gtk_widget_get_visible(GTK_WIDGET(panel.popup)));
    g_assert_true(webkit_web_view_get_is_muted(old));
    show(&panel);
    g_assert_false(webkit_web_view_get_is_muted(panel.view));
    g_assert_true(gtk_widget_get_visible(GTK_WIDGET(panel.popup)));
    g_assert_cmpint(webkit_web_view_get_is_muted(old), ==, panel.popup_was_muted);

    /* Deliver stale callbacks after a replacement popup takes its place. */
    GtkWindow *old_window = g_object_ref(panel.popup);
    popup_close(old, &panel);
    g_assert_null(panel.popup);
    WebKitWebView *popup = WEBKIT_WEB_VIEW(make_popup(panel.view, &panel));
    popup_ready_to_show(old, &panel);
    popup_close(old, &panel);
    popup_close_requested(old_window, &panel);
    g_assert_true(popup_view(&panel) == popup);
    g_assert_false(panel.popup_ready);
    g_object_unref(old_window);
    g_object_unref(old);

    hide_window(&panel);
    show(&panel);
    g_assert_true(webkit_web_view_get_is_muted(popup));
    g_assert_false(gtk_widget_get_visible(GTK_WIDGET(panel.popup)));
    popup_ready_to_show(popup, &panel);
    g_assert_true(gtk_widget_get_visible(GTK_WIDGET(panel.popup)));
    g_assert_false(webkit_web_view_get_is_muted(popup));
    for (int original = 0; original <= 1; ++original) {
        webkit_web_view_set_is_muted(panel.view, original);
        webkit_web_view_set_is_muted(popup, !original);
        hide_window(&panel);
        hide_window(&panel);
        g_assert_true(webkit_web_view_get_is_muted(panel.view));
        g_assert_true(webkit_web_view_get_is_muted(popup));
        show(&panel);
        show(&panel);
        g_assert_cmpint(webkit_web_view_get_is_muted(panel.view), ==, original);
        g_assert_cmpint(webkit_web_view_get_is_muted(popup), ==, !original);
    }
    destroy_popup(&panel);
    g_object_unref(popup);
    gtk_window_destroy(panel.window);
    return 0;
}
