// Exercise the production parking code with real WebKitGTK views, offline.
#define main douyin_application_main
#include "../native/linux/douyin-view.c"
#undef main

int main(void)
{
    gtk_init();
    Panel panel = {0};
    panel.window = GTK_WINDOW(gtk_window_new());
    panel.view = WEBKIT_WEB_VIEW(webkit_web_view_new());
    gtk_window_set_child(panel.window, GTK_WIDGET(panel.view));
    panel.popup = GTK_WINDOW(gtk_window_new());
    WebKitWebView *popup = WEBKIT_WEB_VIEW(webkit_web_view_new());
    gtk_window_set_child(panel.popup, GTK_WIDGET(popup));
    for (int original = 0; original <= 1; ++original) {
        webkit_web_view_set_is_muted(panel.view, original);
        webkit_web_view_set_is_muted(popup, !original);
        hide_window(&panel);
        hide_window(&panel);
        g_assert_true(webkit_web_view_get_is_muted(panel.view));
        g_assert_true(webkit_web_view_get_is_muted(popup));
        park_media(&panel, FALSE);
        g_assert_cmpint(webkit_web_view_get_is_muted(panel.view), ==, original);
        g_assert_cmpint(webkit_web_view_get_is_muted(popup), ==, !original);
    }
    destroy_popup(&panel);
    gtk_window_destroy(panel.window);
    return 0;
}
