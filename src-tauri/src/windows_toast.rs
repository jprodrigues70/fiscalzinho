use windows::{
    core::{HSTRING, Result},
    Data::Xml::Dom::XmlDocument,
    UI::Notifications::{ToastNotification, ToastNotificationManager},
};
use std::hash::{DefaultHasher, Hash, Hasher};

fn escape(text: &str) -> String {
    text.chars()
        .filter(|ch| !ch.is_control() || matches!(ch, '\n' | '\r' | '\t'))
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn toast_xml(title: &str, detail: &str, context: &str, url: &str, button: &str) -> String {
    let (title, detail, context, url, button) =
        (escape(title), escape(detail), escape(context), escape(url), escape(button));
    format!(
        r#"<toast activationType="protocol" launch="{url}">
  <visual>
    <binding template="ToastGeneric">
      <text>{title}</text>
      <text hint-maxLines="2">{detail}</text>
      <text placement="attribution">{context}</text>
    </binding>
  </visual>
  <actions>
    <action content="{button}" arguments="{url}" activationType="protocol" />
  </actions>
</toast>"#
    )
}

fn stream_tag(stream: &str) -> String {
    let mut hasher = DefaultHasher::new();
    stream.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

pub fn show(app_id: &str, title: &str, detail: &str, context: &str, url: &str, button: &str,
    stream: Option<&str>, silent: bool) -> Result<()> {
    let document = XmlDocument::new()?;
    document.LoadXml(&HSTRING::from(toast_xml(title, detail, context, url, button)))?;
    let toast = ToastNotification::CreateToastNotification(&document)?;
    toast.SetSuppressPopup(silent)?;
    if let Some(stream) = stream {
        toast.SetGroup(&HSTRING::from("pipelines"))?;
        toast.SetTag(&HSTRING::from(stream_tag(stream)))?;
    }
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?.Show(&toast)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_an_actionable_toast_with_escaped_fields() {
        let xml = toast_xml("Draft → Ready <MR>", "Título & conteúdo", "equipe \"A\"",
            "https://gitlab.example/test?a=1&b=2", "Abrir MR");
        assert!(xml.contains(r#"activationType="protocol" launch="https://gitlab.example/test?a=1&amp;b=2""#));
        assert!(xml.contains(r#"content="Abrir MR" arguments="https://gitlab.example/test?a=1&amp;b=2""#));
        assert!(xml.contains("Título &amp; conteúdo"));
        let document = XmlDocument::new().unwrap();
        document.LoadXml(&HSTRING::from(xml)).unwrap();
    }

    #[test]
    fn keeps_pipeline_replacement_tags_stable_and_bounded() {
        assert_eq!(stream_tag("instance-a:42:7"), stream_tag("instance-a:42:7"));
        assert_ne!(stream_tag("instance-a:42:7"), stream_tag("instance-b:42:7"));
        assert_eq!(stream_tag("instance-a:42:7").len(), 16);
    }
}
