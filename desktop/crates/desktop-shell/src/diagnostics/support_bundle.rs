use super::{Diagnostics, check_path, open_log_file, redaction};
use chrono::Local;
use serde_json::{Value, json};
use std::{
    fs::OpenOptions,
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
};
use zip::{ZipWriter, write::SimpleFileOptions};

impl Diagnostics {
    pub(super) fn export(
        &self,
        destination: &Path,
        settings: Value,
        tasks: &[Value],
    ) -> io::Result<()> {
        if !destination
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
        {
            return Err(io::Error::other(
                "diagnostic package must have a .zip extension",
            ));
        }
        let parent = destination
            .parent()
            .ok_or_else(|| io::Error::other("no export directory"))?;
        check_path(parent)?;
        let sources = {
            let _lock = self.guard(true)?;
            let today = Local::now().date_naive();
            let mut sources = Vec::new();
            for file in self.files(today)? {
                if file.date > today {
                    continue;
                }
                let input = open_log_file(OpenOptions::new().read(true), &file.path)?;
                let name = file
                    .path
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                sources.push((name, input.take(file.size)));
            }
            sources
        };
        let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
        let mut archive = ZipWriter::new(temporary.as_file_mut());
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut sessions = Vec::new();
        for (name, input) in sources {
            archive.start_file(format!("logs/{name}"), options)?;
            let mut reader = BufReader::new(input);
            let mut line = Vec::new();
            while reader.read_until(b'\n', &mut line)? > 0 {
                if let Ok(record) = serde_json::from_slice::<Value>(&line) {
                    if record["event"] == "session_start" {
                        sessions.push(record);
                    }
                    archive.write_all(&line)?;
                    if !line.ends_with(b"\n") {
                        archive.write_all(b"\n")?;
                    }
                }
                line.clear();
            }
        }
        for (name, data) in [
            (
                "sessions.json",
                json!({ "current": self.session.get(), "retained": sessions }),
            ),
            ("settings.json", settings),
            ("task-history.json", json!(tasks)),
        ] {
            archive.start_file(name, options)?;
            serde_json::to_writer_pretty(&mut archive, &redaction::scrub(data))?;
        }
        archive.finish()?.sync_all()?;
        check_path(parent)?;
        temporary
            .persist_noclobber(destination)
            .map_err(|error| error.error)?;
        Ok(())
    }
}
