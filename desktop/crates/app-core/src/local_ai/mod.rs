mod authorization;
mod codex;
mod error;
mod identity;
mod images;
mod provider;
mod request;
mod sessions;
mod stream;

pub use codex::{CodexClient, CodexTransport};
pub use error::{Error, Result};
pub use identity::validate_id_token;
pub use images::{ImageBackend, ImageCache, ImageService, ImageSession, MAX_IMAGE_REQUEST};
pub use provider::{
    Clock, LocalVault, Provider, SubscriptionGateway, SubscriptionOperation, SubscriptionReply,
    SystemClock, upstream_failure,
};
pub use request::prepare_request;
pub use sessions::{ControlSessions, Session, constant_eq, new_local_key, random_token};
pub use stream::EventStream;

pub const ISSUER: &str = "https://auth.openai.com";
pub const AUTHORIZE: &str = "https://auth.openai.com/api/accounts/authorize";
pub const TOKEN_ENDPOINT: &str = "https://auth.openai.com/api/accounts/oauth/token";
pub const RESOURCE: &str = "https://api.openai.com/v1";
pub const DIRECT_SCOPE: &str = "chatgpt.tokens.use.direct";
pub const SCOPES: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
pub const MAX_BODY: usize = 128 * 1024;
