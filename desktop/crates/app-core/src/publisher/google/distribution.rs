use super::*;

#[derive(Serialize)]
pub struct DistributionClient {
    client_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    client_secret: Option<String>,
}

pub fn distribution_client(body: &Value) -> Result<DistributionClient> {
    let config = &body["installed"];
    let id = config["client_id"]
        .as_str()
        .filter(|id| id.ends_with(".apps.googleusercontent.com"))
        .ok_or_else(|| {
            Error::business(
                "google_configuration_invalid",
                "请选择 Google Cloud 下载的桌面应用 OAuth JSON，不能使用网页应用或用户授权文件。",
            )
        })?;
    // The operator tool deliberately projects only these fields, even if the source contains tokens.
    Ok(DistributionClient {
        client_id: id.into(),
        client_secret: config["client_secret"].as_str().map(str::to_owned),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn distribution_configuration_contains_only_original_desktop_client_fields() {
        let result = distribution_client(&json!({"installed":{"client_id":"test.apps.googleusercontent.com","client_secret":"desktop","refresh_token":"must-not-copy"}})).unwrap();
        assert_eq!(
            serde_json::to_value(result).unwrap(),
            json!({"client_id":"test.apps.googleusercontent.com","client_secret":"desktop"})
        );
        assert!(
            distribution_client(&json!({"web":{"client_id":"test.apps.googleusercontent.com"}}))
                .is_err()
        );
        let result = distribution_client(&json!({"installed":{"client_id":"test.apps.googleusercontent.com","client_secret":42}})).unwrap();
        assert_eq!(
            serde_json::to_value(result).unwrap(),
            json!({"client_id":"test.apps.googleusercontent.com"})
        );
    }
}
