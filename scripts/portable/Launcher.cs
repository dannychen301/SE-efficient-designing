using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using System.Reflection;

[assembly: AssemblyTitle("SEDE 0.2 Stable")]
[assembly: AssemblyVersion("0.2.0.0")]

class Launcher {
    static string Browser() {
        foreach (string relative in new[] { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe" })
            foreach (var folder in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData }) {
                string path = Path.Combine(Environment.GetFolderPath(folder), relative);
                if (File.Exists(path)) return path;
            }
        throw new Exception("Install Edge or Chrome. 未找到 Microsoft Edge 或 Google Chrome，请安装其中一个浏览器。");
    }

    [STAThread]
    static int Main(string[] args) {
        bool check = args.Length == 1 && args[0] == "--check";
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string data = Path.Combine(root, "data");
        try {
            Directory.CreateDirectory(data);
            string browser = check ? null : Browser();
            string runtime = Path.Combine(root, "runtime");
            var start = new ProcessStartInfo(Path.Combine(runtime,"node.exe"), "server.mjs") {
                WorkingDirectory = runtime, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            using (var service = Process.Start(start)) {
                var ready = service.StandardOutput.ReadLineAsync();
                if (!ready.Wait(15000)) throw new Exception("Startup timed out. Extract all files to a writable folder. 启动超时，请确认已完整解压到可写目录。");
                if (ready.Result != "http://127.0.0.1:5282") {
                    string message = service.StandardError.ReadToEnd();
                    if (message.Contains("EADDRINUSE")) throw new Exception("Port 5282 is busy. 端口 5282 已被其他服务占用。请检查是否打开了另一份便携版。");
                    throw new Exception("Local server failed. 无法启动本地服务。\n" + message);
                }
                if (!check) {
                    string profile = Path.Combine(data,"browser");
                    string flags = "--app=" + ready.Result + "/ --no-first-run --no-default-browser-check --disable-background-mode --user-data-dir=\"" + profile + "\"";
                    Process.Start(new ProcessStartInfo(browser, flags) { UseShellExecute = false });
                }
            }
            return 0;
        } catch (Exception e) {
            try { File.WriteAllText(Path.Combine(data,"startup-error.txt"), e.ToString()); } catch {}
            if (!check) MessageBox.Show(e.Message, "SEDE 0.2 Stable", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
