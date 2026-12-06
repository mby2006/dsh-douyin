using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

// Run each phase in a separate process against a fresh, test-only profile.
// The environment options mirror DouyinView exactly: without --no-sandbox the render
// process dies at startup here and every navigation reports ConnectionAborted.
class StorageSmoke {
    [STAThread]
    static int Main(string[] args) {
        if (args.Length != 3) return 2;
        var form = new Form();
        form.ShowInTaskbar = false;
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-32000, -32000); // off-screen; no layered window involved
        form.Size = new Size(500, 400);
        int result = 1;
        var timeout = new Timer { Interval = 30000 };
        timeout.Tick += (s,e) => { Console.Error.WriteLine("WebView2 timed out"); form.Close(); };
        timeout.Start();
        form.Shown += async (s,e) => {
            try {
                var options = new CoreWebView2EnvironmentOptions("--no-sandbox --disable-gpu");
                var env = await CoreWebView2Environment.CreateAsync(null, args[0], options);
                var control = await env.CreateCoreWebView2ControllerAsync(form.Handle);
                var page = control.CoreWebView2;
                page.SetVirtualHostNameToFolderMapping("check.example", args[1], CoreWebView2HostResourceAccessKind.DenyCors);
                page.NavigationCompleted += async (sender, nav) => {
                    try {
                        if (!nav.IsSuccess) throw new Exception(nav.WebErrorStatus.ToString());
                        string phase = args[2];
                        if (phase == "save") await page.ExecuteScriptAsync("document.cookie='check=ok; Max-Age=86400; Secure; SameSite=Strict'");
                        if (phase == "logout") await page.ExecuteScriptAsync("document.cookie='check=; Max-Age=0; Secure; SameSite=Strict'");
                        string found = await page.ExecuteScriptAsync("document.cookie.split('; ').includes('check=ok')");
                        if (found != ((phase == "save" || phase == "read") ? "true" : "false")) throw new Exception("Unexpected cookie state");
                        Console.WriteLine(phase + " OK");
                        result = 0;
                    } catch (Exception error) { Console.Error.WriteLine(error.Message); }
                    finally { control.Close(); form.Close(); }
                };
                page.Navigate("https://check.example/index.html");
            } catch (Exception error) { Console.Error.WriteLine(error.ToString()); form.Close(); }
        };
        Application.Run(form);
        return result;
    }
}
