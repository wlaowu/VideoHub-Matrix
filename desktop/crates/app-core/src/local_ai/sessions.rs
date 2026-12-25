use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use std::{collections::BTreeMap, sync::Mutex};
use subtle::ConstantTimeEq;
pub fn constant_eq(a: &str, b: &str) -> bool {
    a.as_bytes().ct_eq(b.as_bytes()).into()
}
pub fn random_token(length: usize) -> Result<String> {
    let mut raw = vec![0; length];
    getrandom::fill(&mut raw).map_err(|_| Error::internal())?;
    Ok(URL_SAFE_NO_PAD.encode(raw))
}
pub fn new_local_key() -> Result<String> {
    Ok(format!("vb-local-{}", random_token(32)?))
}
#[derive(Clone)]
pub struct Session {
    pub csrf: String,
    pub expires: f64,
}
struct State {
    ticket: Option<String>,
    deadline: f64,
    sessions: BTreeMap<String, Session>,
}
pub struct ControlSessions {
    state: Mutex<State>,
}
impl ControlSessions {
    pub fn new(now: f64) -> Result<Self> {
        Ok(Self {
            state: Mutex::new(State {
                ticket: Some(random_token(32)?),
                deadline: now + 1800.,
                sessions: BTreeMap::new(),
            }),
        })
    }
    pub fn launch_ticket(&self) -> Result<Option<String>> {
        Ok(self
            .state
            .lock()
            .map_err(|_| Error::internal())?
            .ticket
            .clone())
    }
    pub fn bootstrap(&self, ticket: &str, now: f64) -> Result<(String, Session)> {
        let mut state = self.state.lock().map_err(|_| Error::internal())?;
        if state.deadline < now
            || !state
                .ticket
                .as_ref()
                .is_some_and(|t| constant_eq(ticket, t))
        {
            return Err(Error::new(
                "invalid_launch",
                "启动链接已过期或已使用。",
                401,
            ));
        }
        let id = random_token(32)?;
        let session = Session {
            csrf: random_token(32)?,
            expires: now + 43200.,
        };
        state.ticket = None;
        state.sessions.insert(id.clone(), session.clone());
        Ok((id, session))
    }
    pub fn session(&self, id: &str, csrf: Option<&str>, now: f64) -> Result<Session> {
        let state = self.state.lock().map_err(|_| Error::internal())?;
        let session = state
            .sessions
            .get(id)
            .filter(|s| s.expires >= now)
            .ok_or_else(|| {
                Error::new("control_page_locked", "请通过本机启动入口打开控制页。", 401)
            })?;
        if csrf.is_some_and(|value| !constant_eq(value, &session.csrf)) {
            return Err(Error::new(
                "invalid_csrf",
                "控制页会话已失效，请刷新。",
                403,
            ));
        }
        Ok(session.clone())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_use_launch_expiry_and_csrf_do_not_extend_session() {
        let control = ControlSessions::new(100.).unwrap();
        let ticket = control.launch_ticket().unwrap().unwrap();
        assert!(control.bootstrap("wrong", 100.).is_err());
        let (id, session) = control.bootstrap(&ticket, 100.).unwrap();
        assert!(control.bootstrap(&ticket, 100.).is_err());
        assert_eq!(
            control
                .session(&id, Some("wrong"), 100.)
                .err()
                .unwrap()
                .code,
            "invalid_csrf"
        );
        assert!(control.session(&id, Some(&session.csrf), 43300.).is_ok());
        assert_eq!(
            control.session(&id, None, 43301.).err().unwrap().code,
            "control_page_locked"
        );
        let expired = ControlSessions::new(100.).unwrap();
        assert!(
            expired
                .bootstrap(&expired.launch_ticket().unwrap().unwrap(), 1901.)
                .is_err()
        );
    }
}
