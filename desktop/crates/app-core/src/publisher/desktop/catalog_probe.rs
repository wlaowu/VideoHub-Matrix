use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// No catalog identity, URL, proxy, subprocess output or account data crosses IPC.
#[derive(Serialize)]
pub struct CatalogProbe {
    pub cached: bool,
    pub youtube: &'static str,
    pub source: Option<&'static str>,
}

impl PublisherDesktop {
    fn catalog_probe_options(&self, scope: &str, theater: Theater) -> Result<DownloadOptions> {
        let c = self.lock()?;
        let store = self.publish_workspace(&c, scope)?;
        if !store
            .owner()
            .is_some_and(platform_account::valid_youtube_owner)
        {
            return Err(Error::business(
                "workspace_not_ready",
                "请先进入 YouTube 工作区。",
            ));
        }
        if self.execution(&c)?.busy()? {
            return Err(Error::business("resource_busy", "任务执行中，暂不抽检。"));
        }
        let settings = store.settings()?;
        settings.preview_theater(theater)?;
        services::validate_proxy(&settings.proxy)?;
        let mut options = DownloadOptions::from_settings(&settings);
        options.preflight_timeout = Some(Duration::from_secs(15));
        Ok(options)
    }

    // One foreground read. Do not enter planning, mutate source history or start a job.
    pub fn probe_catalog_source(
        &self,
        scope: &str,
        theater: Theater,
        request: &str,
        id: &str,
        refresh: bool,
        check_site: impl FnOnce(&str, &AtomicBool) -> &'static str,
    ) -> Result<CatalogProbe> {
        if !rules::valid_video_id(id) {
            return Err(Error::business("resource_input", "片源编号无效。"));
        }
        let result = self.account.with_resource_request(request, |stop| {
            let options = self.catalog_probe_options(scope, theater)?;
            let execution = {
                let c = self.lock()?;
                self.execution(&c)?.clone()
            };
            let visit = execution.source_visit(scope, theater, &options.proxy, id);
            let query = ResourceQuery::Videos {
                filters: CatalogQuery {
                    video_id: Some(id.to_owned()),
                    ..Default::default()
                },
            };
            let unavailable = || Error::business("resource_not_found", "该片源当前不可见。");
            let start = Instant::now();
            let page = self
                .account
                .youtube_catalog_page(scope, &query, theater, None)?
                .ok_or_else(unavailable)?;
            let video = page
                .page
                .items
                .iter()
                .find(|item| item.id == id && !automation::selection::withdrawn(item))
                .ok_or_else(unavailable)?;
            let url = source_url(&video.url)?;
            if video_id(&url)? != id {
                return Err(unavailable());
            }
            // No workspace lock is held during the catalog, HTTP or downloader calls.
            let recheck = || {
                if stop.load(Ordering::SeqCst) {
                    return Err(Error::business("resource_cancelled", "已取消抽检。"));
                }
                if self.catalog_probe_options(scope, theater)?.proxy != options.proxy {
                    return Err(Error::business("network_changed", "网络设置已变化。"));
                }
                if start.elapsed().as_millis() >= page.valid_for_ms as u128 {
                    return Err(unavailable());
                }
                Ok(())
            };
            recheck()?;
            let youtube = check_site(&options.proxy, stop);
            recheck()?;
            if youtube != "ok" {
                visit.invalidate();
                return Ok(CatalogProbe {
                    youtube,
                    cached: false,
                    source: None,
                });
            }
            if !refresh && let Some((_, metadata)) = visit.lookup() {
                return Ok(CatalogProbe {
                    youtube,
                    cached: true,
                    source: Some(SourceObservation::reason_from(metadata.as_ref().err())),
                });
            }
            let metadata = self
                .media
                .source_metadata(&url, &options, stop)
                .and_then(|item| {
                    item.validate(&url)?;
                    Ok(item)
                });
            recheck()?;
            visit.record(&metadata);
            Ok(CatalogProbe {
                cached: false,
                youtube,
                source: Some(SourceObservation::reason_from(metadata.as_ref().err())),
            })
        });
        // The catalog withdraws visible rows on its own scope/access codes.
        // Keep task-specific session errors out of the generic network fallback.
        result.map_err(|error| match error.code.as_str() {
            "workspace_owner_mismatch" | "session_changed" | "workspace_not_ready" => {
                Error::business("resource_scope", "资源会话已变化。")
            }
            "account_login_required" | "SESSION_EXPIRED" => {
                Error::business("resource_session", "请重新登录。")
            }
            "youtube_access_required" | "PRODUCT_ACCESS_REQUIRED" => {
                Error::business("resource_access", "请刷新会员授权。")
            }
            _ => error,
        })
    }
}
