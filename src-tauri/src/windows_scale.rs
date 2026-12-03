use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller3;
use windows::{
    core::Interface,
    UI::ViewManagement::UISettings,
    Win32::{Foundation::HWND, UI::HiDpi::GetDpiForWindow},
};

pub fn sync(window: &WebviewWindow) -> tauri::Result<()> {
    let hwnd = window.hwnd()?.0 as isize;
    window.with_webview(move |webview| unsafe {
        let dpi = GetDpiForWindow(HWND(hwnd as _));
        let Ok(controller) = webview.controller().cast::<ICoreWebView2Controller3>() else { return };
        if dpi == 0 { return }

        let text_scale = UISettings::new().and_then(|settings| settings.TextScaleFactor()).unwrap_or(1.0);
        let expected = f64::from(dpi) / 96.0 * text_scale;
        let mut actual = 0.0;
        if controller.RasterizationScale(&mut actual).is_ok() && (expected - actual).abs() > 0.01 {
            let _ = controller.SetRasterizationScale(expected);
        }
    })
}
