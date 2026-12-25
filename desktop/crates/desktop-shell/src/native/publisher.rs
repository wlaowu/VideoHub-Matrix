use super::{platform::PlatformHttp, secure::DpapiVault};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use videobuddy_youtube_core::publisher::{
    AccountGateway, AccountReply, DesktopAccount, Error, PublisherDesktop, Result, SecretStorage,
    WorkspaceSecrets, YouTubeMembership,
};

#[cfg(test)]
mod crash_tests;
#[cfg(test)]
mod legacy_tests;
#[cfg(test)]
mod local_ai_acceptance;
#[cfg(test)]
mod local_workspace_tests;
#[cfg(test)]
mod pipeline_tests;
#[cfg(test)]
mod relocation_tests;
#[cfg(test)]
mod server_tests;
#[cfg(test)]
mod v060_tests;

struct VaultFactory {
    root: PathBuf,
    youtube: bool,
}
impl WorkspaceSecrets for VaultFactory {
    fn workspace(&self, path: &Path) -> Arc<dyn SecretStorage> {
        Arc::new(DpapiVault::new(
            path.join("secure"),
            if self.youtube {
                "VideoBuddy-YouTube.Workspace.v1"
            } else {
                "VideoPublisherDesktop.Workspace.v1"
            },
        ))
    }
    fn legacy(&self) -> Arc<dyn SecretStorage> {
        Arc::new(DpapiVault::new(
            self.root.join("secure"),
            if self.youtube {
                "VideoBuddy-YouTube.PersonalLocalAI.v1"
            } else {
                "VideoPublisher.PersonalLocalAI.v1"
            },
        ))
    }
    fn legacy_at(&self, path: &Path) -> Arc<dyn SecretStorage> {
        Arc::new(DpapiVault::new(
            path.join("secure"),
            if self.youtube {
                "VideoBuddy-YouTube.PersonalLocalAI.v1"
            } else {
                "VideoPublisher.PersonalLocalAI.v1"
            },
        ))
    }
}
pub(crate) struct PublisherState(pub(crate) Result<PublisherDesktop>);
struct NoPublisherGateway;
impl AccountGateway for NoPublisherGateway {
    fn request(
        &self,
        _: &str,
        _: &str,
        _: &str,
        _: &str,
        _: Option<&serde_json::Value>,
        _: Option<&str>,
    ) -> Result<AccountReply> {
        Err(Error::business(
            "publisher_service_unavailable",
            "此服务未接入 VideoHub。",
        ))
    }
}
impl PublisherState {
    #[cfg(test)]
    pub(crate) fn new(root: PathBuf, output: PathBuf) -> Self {
        Self::with_cache(root, output, None)
    }
    #[cfg(test)]
    pub(crate) fn with_cache(root: PathBuf, output: PathBuf, cache: Option<PathBuf>) -> Self {
        Self::with_update_gate(
            root,
            output,
            cache,
            Arc::new(videobuddy_youtube_core::updates::UpdateGate::new(false)),
            None,
        )
    }
    pub(crate) fn with_update_gate(
        root: PathBuf,
        output: PathBuf,
        cache: Option<PathBuf>,
        gate: Arc<videobuddy_youtube_core::updates::UpdateGate>,
        youtube: Option<Arc<dyn YouTubeMembership>>,
    ) -> Self {
        let youtube_only = youtube.is_some();
        let vault = Arc::new(DpapiVault::new(
            root.join("accounts-secure"),
            if youtube_only {
                "VideoBuddy-YouTube.PlatformAccount.v1"
            } else {
                "VideoPublisherDesktop.PlatformAccount.v1"
            },
        ));
        let account = match youtube {
            Some(authority) => {
                DesktopAccount::open_youtube(&root, vault, Arc::new(NoPublisherGateway), authority)
            }
            None => DesktopAccount::open(&root, vault, Arc::new(PlatformHttp)),
        };
        Self(account.and_then(|account| {
            let account = account.with_update_gate(gate);
            if let Some(cache) = cache {
                account.configure_resource_cache(&cache)?;
            }
            let media = Arc::new(super::media::NativeMedia::open()?);
            Ok(PublisherDesktop::new(
                account,
                Arc::new(VaultFactory {
                    root,
                    youtube: youtube_only,
                }),
                output,
                media,
                Arc::new(super::ai::AiHttp),
                Arc::new(super::google::GoogleHttp),
                Arc::new(super::ai::AiHttp),
            ))
        }))
    }
}
