#[cfg(test)]
use crate::legacy_json::python_json;
#[cfg(test)]
use serde_json::Value;
use sha2::{Digest, Sha256};

pub(super) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn stored_path(path: &std::path::Path) -> String {
    let value = path.to_string_lossy();
    if let Some(tail) = value.strip_prefix("\\\\?\\UNC\\") {
        format!("\\\\{tail}")
    } else {
        value.strip_prefix("\\\\?\\").unwrap_or(&value).to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn python_unicode_sort_and_separator_contract() {
        assert_eq!(
            python_json(&serde_json::json!("\u{7f}"), false),
            "\"\\u007f\""
        );
        let value = serde_json::json!({"z":"中文😀","a":[1,1.0,true,null]});
        assert_eq!(
            python_json(&value, false),
            "{\"a\": [1, 1.0, true, null], \"z\": \"\\u4e2d\\u6587\\ud83d\\ude00\"}"
        );
        assert_eq!(
            python_json(
                &serde_json::json!(["https://example.test", "publisher", "user-1"]),
                true
            ),
            "[\"https://example.test\",\"publisher\",\"user-1\"]"
        );
    }
    #[test]
    fn original_generated_common_samples_match() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../contracts/fixtures/publisher-compatibility.json");
        let fixtures: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        for case in fixtures["python_json"].as_array().unwrap() {
            let result = python_json(&case["input"], case["compact"].as_bool().unwrap());
            assert_eq!(
                result,
                case["output"].as_str().unwrap(),
                "input: {}",
                case["input"]
            );
            assert_eq!(digest(result.as_bytes()), case["sha256"].as_str().unwrap());
        }
        for (name, operation) in [
            (
                "source_url",
                super::super::source_url as fn(&str) -> crate::publisher::Result<String>,
            ),
            ("channel_scan_url", super::super::channel_scan_url),
            ("video_id", super::super::video_id),
        ] {
            for case in fixtures[name].as_array().unwrap() {
                let result = operation(case["input"].as_str().unwrap()).ok();
                assert_eq!(
                    result.as_deref(),
                    case["output"].as_str(),
                    "{name} {}",
                    case["input"]
                );
            }
        }
    }
}
