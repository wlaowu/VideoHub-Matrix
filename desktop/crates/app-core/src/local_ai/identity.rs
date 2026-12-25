use super::*;
use base64::{
    Engine,
    engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD},
};
use serde_json::Value;
fn invalid() -> Error {
    Error::new(
        "identity_validation_failed",
        "账号身份校验未通过，请重新授权。",
        401,
    )
}
fn decode(value: &str) -> Result<Vec<u8>> {
    URL_SAFE_NO_PAD
        .decode(value)
        .or_else(|_| URL_SAFE.decode(value))
        .map_err(|_| invalid())
}
fn timestamp(value: &Value) -> Option<f64> {
    if let Some(number) = value.as_f64() {
        Some(number.trunc())
    } else {
        value.as_str()?.trim().parse::<i64>().ok().map(|n| n as f64)
    }
}
pub fn validate_id_token(
    token: &str,
    jwks: &Value,
    client: &str,
    nonce: Option<&str>,
    subject: Option<&str>,
    now: f64,
) -> Result<Value> {
    let parts: Vec<_> = token.split('.').collect();
    if parts.len() != 3 {
        return Err(invalid());
    }
    let header: Value = serde_json::from_slice(&decode(parts[0])?).map_err(|_| invalid())?;
    if header["alg"] != "RS256" {
        return Err(invalid());
    }
    let candidates: Vec<_> = jwks["keys"]
        .as_array()
        .ok_or_else(invalid)?
        .iter()
        .filter(|key| {
            key["kid"] == header["kid"]
                && key["kty"] == "RSA"
                && key.get("use").is_none_or(|value| value == "sig")
        })
        .collect();
    if candidates.len() != 1 {
        return Err(invalid());
    }
    let key = candidates[0];
    let n = decode(key["n"].as_str().ok_or_else(invalid)?)?;
    let e = decode(key["e"].as_str().ok_or_else(invalid)?)?;
    let signature = decode(parts[2])?;
    ring::signature::RsaPublicKeyComponents { n: &n, e: &e }
        .verify(
            &ring::signature::RSA_PKCS1_1024_8192_SHA256_FOR_LEGACY_USE_ONLY,
            format!("{}.{}", parts[0], parts[1]).as_bytes(),
            &signature,
        )
        .map_err(|_| invalid())?;
    let claims: Value = serde_json::from_slice(&decode(parts[1])?).map_err(|_| invalid())?;
    let expiry = timestamp(&claims["exp"]).ok_or_else(invalid)?;
    let issued = timestamp(&claims["iat"]).ok_or_else(invalid)?;
    let sub = claims["sub"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(invalid)?;
    let audiences = match &claims["aud"] {
        Value::String(value) => vec![value.as_str()],
        Value::Array(values) => values
            .iter()
            .map(|v| v.as_str().ok_or_else(invalid))
            .collect::<Result<Vec<_>>>()?,
        _ => return Err(invalid()),
    };
    if claims["iss"] != ISSUER
        || expiry <= now - 30.
        || issued > now + 30.
        || claims
            .get("nbf")
            .is_some_and(|v| timestamp(v).is_none_or(|t| t > now + 30.))
        || !audiences.contains(&client)
        || claims.get("azp").is_some_and(|v| v != client)
        || (audiences.len() > 1 && claims["azp"] != client)
        || nonce.is_some_and(|n| !constant_eq(claims["nonce"].as_str().unwrap_or(""), n))
        || subject.is_some_and(|s| !constant_eq(sub, s))
    {
        return Err(invalid());
    }
    Ok(claims)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_signed_claim_cases_and_request_contracts_match() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../contracts/fixtures/local-ai-compatibility.json"
        ))
        .unwrap();
        for case in fixture["identities"].as_array().unwrap() {
            let result = validate_id_token(
                case["token"].as_str().unwrap(),
                &fixture["jwks"],
                "oaiapp_synthetic",
                Some("synthetic-nonce"),
                Some("synthetic-person"),
                fixture["now"].as_f64().unwrap(),
            );
            if case["expected"].get("claims").is_some() {
                assert_eq!(result.unwrap(), case["expected"]["claims"]);
            } else {
                assert_eq!(
                    result.unwrap_err().code,
                    case["expected"]["code"].as_str().unwrap()
                );
            }
        }
        let token = fixture["identities"][0]["token"].as_str().unwrap();
        let unsigned = format!(
            "{}.{}.",
            URL_SAFE_NO_PAD.encode(b"{\"alg\":\"none\"}"),
            URL_SAFE_NO_PAD.encode(b"{\"sub\":\"synthetic-person\"}")
        );
        assert!(
            validate_id_token(
                &unsigned,
                &fixture["jwks"],
                "oaiapp_synthetic",
                None,
                None,
                fixture["now"].as_f64().unwrap()
            )
            .is_err()
        );
        let mut parts: Vec<_> = token.split('.').map(str::to_owned).collect();
        parts[2] = URL_SAFE_NO_PAD.encode(vec![0; 256]);
        assert!(
            validate_id_token(
                &parts.join("."),
                &fixture["jwks"],
                "oaiapp_synthetic",
                None,
                None,
                fixture["now"].as_f64().unwrap()
            )
            .is_err()
        );
        for case in fixture["requests"].as_array().unwrap() {
            let result = prepare_request(&case["input"]);
            if case["expected"].get("body").is_some() {
                assert_eq!(result.unwrap(), case["expected"]["body"]);
            } else {
                let error = result.unwrap_err();
                assert_eq!(error.code, case["expected"]["code"].as_str().unwrap());
                assert_eq!(
                    u64::from(error.status),
                    case["expected"]["status"].as_u64().unwrap()
                );
            }
        }
    }
}
