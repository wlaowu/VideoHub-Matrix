// Test-only WinForms host. The browser only sees the copied front-end and read-only snapshots.
using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

class WebViewReview : Form {
    const string Origin = "https://station.invalid/";
    CoreWebView2Controller controller;
    CoreWebView2 view;
    string dir = Environment.CurrentDirectory;
    bool external;
    protected override bool ShowWithoutActivation { get { return true; } }

    [STAThread]
    public static void Main() {
        Console.OutputEncoding = new System.Text.UTF8Encoding(false);
        Application.EnableVisualStyles();
        Application.Run(new WebViewReview());
    }
    WebViewReview() {
        Text = "VideoHub Matrix offline UI review";
        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = new Rectangle(-8000, -6000, 1440, 900);
        Shown += Run;
    }
    async void Run(object sender, EventArgs e) {
        try {
            var options = new CoreWebView2EnvironmentOptions();
            options.Language = "zh-CN";
            options.AdditionalBrowserArguments = "--disable-background-networking --disable-component-update";
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dir, "profile"), options);
            controller = await env.CreateCoreWebView2ControllerAsync(Handle);
            controller.ShouldDetectMonitorScaleChanges = false;
            controller.BoundsMode = CoreWebView2BoundsMode.UseRawPixels;
            controller.IsVisible = true;
            view = controller.CoreWebView2;
            view.Settings.AreHostObjectsAllowed = false;
            view.Settings.IsWebMessageEnabled = false;
            view.Settings.IsPasswordAutosaveEnabled = false;
            view.Settings.IsGeneralAutofillEnabled = false;
            view.SetVirtualHostNameToFolderMapping("station.invalid", Path.Combine(dir, "dist"), CoreWebView2HostResourceAccessKind.DenyCors);
            view.NavigationStarting += (s, args) => { if (!args.Uri.StartsWith(Origin, StringComparison.Ordinal)) args.Cancel = true; };
            view.NewWindowRequested += (s, args) => { args.Handled = true; };
            view.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            view.WebResourceRequested += (s, args) => {
                if (!args.Request.Uri.StartsWith(Origin, StringComparison.Ordinal) && !args.Request.Uri.StartsWith("data:", StringComparison.Ordinal)) {
                    external = true;
                    args.Response = env.CreateWebResourceResponse(null, 403, "Offline", "");
                }
            };
            await view.AddScriptToExecuteOnDocumentCreatedAsync(File.ReadAllText("snapshot.js"));
            Console.WriteLine(env.BrowserVersionString);
            foreach (var theme in new [] {"light", "dark", "contrast"}) {
                var navigation = new TaskCompletionSource<bool>();
                EventHandler<CoreWebView2NavigationCompletedEventArgs> handler = (s, args) => navigation.TrySetResult(args.IsSuccess);
                view.NavigationCompleted += handler;
                view.Navigate(Origin + "index.html?theme=" + theme + "#station");
                if (!await navigation.Task) throw new Exception("Local navigation failed");
                view.NavigationCompleted -= handler;
                foreach (var scale in new [] {1.0, 1.25, 1.5, 2.0}) {
                    controller.RasterizationScale = scale;
                    foreach (var page in new [] {"home", "discover", "mine", "creators", "tasks", "issues", "history", "settings", "info"}) {
                        await view.ExecuteScriptAsync("location.hash='" + (page == "home" ? "station" : "station/" + page) + "'");
                        await Check(page, theme, scale, 1440, 900);
                    }
                }
                controller.RasterizationScale = 1;
                foreach (var size in new [] {new Size(760,560), new Size(1280,720), new Size(1366,768), new Size(1920,1080), new Size(2560,1440), new Size(3840,2160),new Size(390,740)}) {
                    await Check("info", theme, 1, size.Width, size.Height);
                }
            }
            if (external) throw new Exception("Unexpected web resource");
        } catch (Exception error) {
            Console.Error.WriteLine(error.GetType().Name + " " + error.Message);
            Environment.ExitCode = 1;
        } finally {
            if (controller != null) controller.Close();
            Close();
        }
    }
    async Task Check(string page, string theme, double scale, int width, int height) {
        ClientSize = new Size(width, height);
        controller.Bounds = new Rectangle(0,0,width,height);
        string result = "null";
        for (int i=0; i<50 && result=="null";i++) {
            await Task.Delay(i==0 ? 120 : 50);
            result = await view.ExecuteScriptAsync("window.uiReport('" + page + "'," + width + "," + height + "," + (int)(scale*100) + ")");
        }
        if (result == "null") throw new Exception("View not ready: " + page + " " + scale + " " + width);
        Console.WriteLine(result);
        if ((page=="home" || page=="history" || page=="mine") && width==1440) {
            using (var file = File.Create(Path.Combine("evidence", page + "-" + theme + "-" + (int)(scale*100) + ".png"))) {
                await view.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
            }
        }
    }
}
