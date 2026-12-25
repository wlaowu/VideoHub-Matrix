use super::*;
use std::collections::BTreeMap;

const TTL: Duration = Duration::from_secs(600);
const CAPACITY: usize = 128;

// The catalog still controls visibility. These observations are neither
// authorization nor proof that a download can finish. Never serialize them.
#[derive(Default)]
pub(super) struct SourceCache {
    route: Option<(String, Theater, String)>,
    generation: u64,
    entries: BTreeMap<String, (Instant, Option<SourceMetadata>)>,
}

impl SourceCache {
    fn clear(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.entries.clear();
        self.route = None;
    }
}

// Never hold this mutex while checking permissions, the site or the downloader.
pub(in crate::publisher) struct Visit<'a> {
    cache: &'a Mutex<SourceCache>,
    generation: u64,
    id: String,
    started: Instant,
}

impl Execution {
    pub(in crate::publisher) fn clear_source_cache(&self) {
        if let Ok(mut cache) = self.source_cache.lock() {
            cache.clear();
        }
    }

    pub(in crate::publisher) fn source_visit(
        &self,
        scope: &str,
        theater: Theater,
        proxy: &str,
        id: &str,
    ) -> Visit<'_> {
        Visit::begin(&self.source_cache, scope, theater, proxy, id)
    }
}

impl<'a> Visit<'a> {
    fn begin(
        cache: &'a Mutex<SourceCache>,
        scope: &str,
        theater: Theater,
        proxy: &str,
        id: &str,
    ) -> Self {
        let route = (scope.to_owned(), theater, proxy.to_owned());
        let generation = cache
            .lock()
            .map(|mut c| {
                if c.route.as_ref() != Some(&route) {
                    c.clear();
                    c.route = Some(route);
                }
                c.generation
            })
            .unwrap_or_default();
        Self {
            cache,
            generation,
            id: id.to_owned(),
            started: Instant::now(),
        }
    }

    pub(in crate::publisher) fn lookup(&self) -> Option<(Instant, Result<SourceMetadata>)> {
        let cache = self.cache.lock().ok()?;
        let (at, source) = cache.entries.get(&self.id)?;
        if cache.generation != self.generation || at.elapsed() >= TTL {
            return None;
        }
        Some((
            *at,
            source.clone().ok_or_else(|| {
                Error::business(
                    "source_metadata_bot_challenge",
                    "上次检测该片源时要求人机验证。",
                )
            }),
        ))
    }

    pub(in crate::publisher) fn invalidate(&self) {
        if let Ok(mut cache) = self.cache.lock()
            && self.generation == cache.generation
            && cache
                .entries
                .get(&self.id)
                .is_some_and(|(at, _)| *at <= self.started)
        {
            cache.entries.remove(&self.id);
        }
    }

    pub(in crate::publisher) fn record(&self, result: &Result<SourceMetadata>) {
        let Ok(mut cache) = self.cache.lock() else {
            return;
        };
        if self.generation != cache.generation
            || cache
                .entries
                .get(&self.id)
                .is_some_and(|(at, _)| *at > self.started)
        {
            return;
        }
        cache.entries.remove(&self.id);
        let source = match result {
            Ok(item) if item.source_id == self.id => Some(item.clone()),
            Err(e) if e.code == "source_metadata_bot_challenge" => None,
            _ => return,
        };
        cache.entries.retain(|_, (at, _)| at.elapsed() < TTL);
        if cache.entries.len() >= CAPACITY
            && let Some((id, _)) = cache.entries.iter().min_by_key(|(_, (at, _))| *at)
        {
            let oldest = id.clone();
            cache.entries.remove(&oldest);
        }
        cache
            .entries
            .insert(self.id.clone(), (self.started, source));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_reuse_expires_and_discards_late_writes() {
        let cache = Mutex::new(SourceCache::default());
        let visit = |scope: &str, theater, proxy: &str| {
            Visit::begin(&cache, scope, theater, proxy, "AAAAAAAAAAA")
        };
        let a = || visit("a", Theater::Zh, "");
        let bot = Err(Error::business("source_metadata_bot_challenge", "test"));
        let mut old = a();
        old.started -= TTL;
        old.record(&bot);
        assert!(a().lookup().is_none());
        for (session, theater, proxy) in [
            ("b", Theater::Zh, ""),
            ("a", Theater::En, ""),
            ("a", Theater::Zh, "proxy"),
        ] {
            let pending = a();
            pending.record(&bot);
            assert!(a().lookup().unwrap().1.is_err());
            assert!(visit(session, theater, proxy).lookup().is_none());
            let current = a();
            pending.record(&bot);
            assert!(current.lookup().is_none());
        }
        a().record(&bot);
        a().record(&Err(Error::business(
            "source_metadata_access_denied",
            "test",
        )));
        assert!(a().lookup().is_none());
    }
}
