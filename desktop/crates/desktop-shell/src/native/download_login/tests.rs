use super::*;

const SAMPLE: &str = "# Netscape HTTP Cookie File\r\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t4102444800\tSAPISID\tsynthetic-only\r\n";
const VIDEO: &str = "https://www.youtube.com/watch?v=AAAAAAAAAAA";

fn choose(login: &Login, action: Action, path: PathBuf) -> Result<Status> {
    login.apply(action, Some(selected_file(action, path)?))
}

#[test]
fn only_valid_youtube_rows_survive_import() {
    let mixed = format!(
        "\u{feff}{SAMPLE}.example.test\tTRUE\t/\tTRUE\t0\tignore\tprivate-other\n.youtube.com\tTRUE\t/\tTRUE\t1\tignore\texpired\n"
    );
    let filtered = file::normalized(&mixed).unwrap();
    assert!(filtered.contains("synthetic-only"));
    assert!(!filtered.contains("private-other") && !filtered.contains("expired"));
    assert_eq!(file::normalized(&filtered).unwrap(), filtered);
    for malformed in [
        SAMPLE.replace(".youtube.com", ".youtube.com.example.org"),
        SAMPLE.replace("4102444800", "1"),
        SAMPLE.replace("SAPISID", "PREF"),
        SAMPLE.replace("synthetic-only", ""),
        SAMPLE.replace("synthetic-only", "x\tvalue"),
        SAMPLE.replace("synthetic-only", "x\0value"),
        SAMPLE.replace("TRUE", "Maybe"),
        SAMPLE.replace("Netscape", "Other"),
        "not an export".to_owned(),
    ] {
        let e = file::normalized(&malformed).unwrap_err();
        assert_eq!(e.code, "download_cookie_invalid");
        assert!(!format!("{e:?}").contains("synthetic-only"));
    }
    let directory = tempfile::tempdir().unwrap();
    let over = directory.path().join("over.txt");
    fs::write(&over, vec![b' '; 2 * 1024 * 1024 + 1]).unwrap();
    assert!(file::import(&over).is_err());
    let wrong = directory.path().join("unrelated.log");
    fs::write(&wrong, SAMPLE).unwrap();
    assert!(file::import(&wrong).is_err());
    assert!(!disk_path(Path::new("relative.txt")));
    #[cfg(windows)]
    assert!(!disk_path(Path::new(
        r"\\unavailable.invalid\share\other.txt"
    )));
}

#[test]
fn download_login_recheck_does_not_promote_an_expired_millisecond_file_to_valid_seconds() {
    // Netscape timestamps are seconds. A pasted millisecond timestamp for 2023
    // should never be accepted as a session valid for another 50,000 years.
    for expiry in ["1700000000000", "9223372036854775807", "-0"] {
        assert!(
            file::normalized(&SAMPLE.replace("4102444800", expiry)).is_err(),
            "{expiry}"
        );
    }
    assert!(file::normalized(&SAMPLE.replace("4102444800", "0")).is_ok());
}

#[test]
fn file_vault_is_scoped_redacted_atomic_and_uses_a_disposable_copy() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("owner-a");
    let login = Login::at(&root, temp.path());
    let export = temp.path().join("有 空格.txt");
    fs::write(&export, SAMPLE).unwrap();
    let status = choose(&login, Action::Import, export.clone()).unwrap();
    assert_eq!(status.mode, Mode::File);
    let serialized = serde_json::to_string(&status).unwrap();
    assert!(!serialized.contains("synthetic-only"));
    assert!(!serialized.contains("有 空格"));
    let encrypted = fs::read(login.vault.path()).unwrap();
    assert!(!String::from_utf8_lossy(&encrypted).contains("synthetic-only"));
    let other = Login::at(&temp.path().join("owner-b"), temp.path());
    assert_ne!(other.profile, login.profile);
    assert_eq!(
        other.apply(Action::Status, None).unwrap().mode,
        Mode::Anonymous
    );
    // Another workspace cannot use a copied envelope, even under the same Windows user.
    fs::create_dir_all(other.vault.path().parent().unwrap()).unwrap();
    fs::write(other.vault.path(), &encrypted).unwrap();
    assert!(other.apply(Action::Status, None).is_err());
    assert_eq!(fs::read(other.vault.path()).unwrap(), encrypted);
    assert!(login.apply(Action::UseFirefox, None).is_err());
    let bad = temp.path().join("bad.txt");
    fs::write(&bad, "bad").unwrap();
    assert!(choose(&login, Action::Import, bad).is_err());
    assert!(login.apply(Action::Import, None).unwrap().cancelled);
    assert_eq!(fs::read(login.vault.path()).unwrap(), encrypted);
    let mut args = vec!["--no-warnings".into()];
    let jar = login.attach(&mut args).unwrap().unwrap();
    let path = jar.path().to_owned();
    assert_eq!(
        args,
        vec![OsString::from("--cookies"), path.clone().into_os_string()]
    );
    assert_ne!(path, export);
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        file::normalized(SAMPLE).unwrap()
    );
    fs::write(&path, "updated-by-tool").unwrap();
    drop(jar);
    assert!(!path.exists());
    assert_eq!(fs::read_to_string(export).unwrap(), SAMPLE);
    let reopened = Login::at(&root, temp.path());
    assert_eq!(
        reopened.apply(Action::Status, None).unwrap().mode,
        Mode::File
    );
    assert_eq!(
        reopened.apply(Action::Clear, None).unwrap().mode,
        Mode::Anonymous
    );
    let mut args = vec![];
    assert!(login.attach(&mut args).unwrap().is_none());
    assert!(args.is_empty());
    fs::write(login.vault.path(), b"broken").unwrap();
    assert!(login.apply(Action::Clear, None).is_err());
    assert!(login.attach(&mut args).is_err());
    assert_eq!(fs::read(login.vault.path()).unwrap(), b"broken");
}

#[test]
fn choosing_program_does_not_consent_or_allow_unrelated_executables() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("workspace");
    let login = Login::at(&root, temp.path());
    let install = temp.path().join("自定义 安装");
    fs::create_dir_all(&install).unwrap();
    let program = install.join("firefox.exe");
    fs::write(&program, b"synthetic-only").unwrap();
    assert!(choose(&login, Action::ChooseFirefox, program.clone()).is_err());
    for name in ["xul.dll", "application.ini", "other.exe"] {
        fs::write(install.join(name), b"synthetic-only").unwrap();
    }
    assert!(choose(&login, Action::ChooseFirefox, install.join("other.exe")).is_err());
    let status = choose(&login, Action::ChooseFirefox, program.clone()).unwrap();
    assert_eq!(status.mode, Mode::Anonymous);
    assert!(status.custom_path && status.firefox_available);
    assert_eq!(status.firefox_path.as_ref(), Some(&program));
    assert!(login.apply(Action::UseFirefox, None).is_err());
    let reopened = Login::at(&root, temp.path());
    assert_eq!(
        reopened
            .apply(Action::Status, None)
            .unwrap()
            .firefox_path
            .as_ref(),
        Some(&program)
    );
    fs::remove_file(program).unwrap();
    let missing = reopened.apply(Action::Status, None).unwrap();
    assert!(missing.custom_path && !missing.firefox_available);
    assert!(reopened.apply(Action::OpenFirefox, None).is_err());
    assert!(
        !reopened
            .apply(Action::ResetFirefox, None)
            .unwrap()
            .custom_path
    );
}

// Build a synthetic metadata-only database. This test never reads a browser profile.
fn profile_fixture(db: &Path, state: &str) {
    let status = Command::new(super::super::installation::node().unwrap())
        .args(["--no-warnings", "-e", r#"
            const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
            db.exec("CREATE TABLE moz_cookies (host TEXT, path TEXT, name TEXT, expiry INTEGER, originAttributes TEXT)");
            const state = process.argv[2];
            if (state !== 'blank') db.prepare("INSERT INTO moz_cookies VALUES(?,?,?,?,?)").run(
                state === 'other' ? '.example.invalid' : '.youtube.com', '/',
                state === 'guest' ? 'PREF' : 'SAPISID',
                state === 'expired' ? 1 : state === 'expired_ms' ? Date.now()-5000 :
                state === 'active_ms' ? Date.now()+600000 : 4102444800,
                state === 'container' ? '^userContextId=4' : '');
            db.close();
        "#])
        .arg(db)
        .arg(state)
        .status().unwrap();
    assert!(status.success());
}

#[test]
fn download_login_recheck_rejects_blank_guest_expired_and_corrupt_profiles_without_switching() {
    let temp = tempfile::tempdir().unwrap();
    let login = Login::at(&temp.path().join("workspace"), temp.path());
    fs::create_dir_all(&login.profile).unwrap();
    let db = login.profile.join("cookies.sqlite");
    let original = temp.path().join("test.txt");
    fs::write(&original, SAMPLE).unwrap();
    choose(&login, Action::Import, original).unwrap();
    let old = fs::read(login.vault.path()).unwrap();
    for state in [
        "blank",
        "guest",
        "expired",
        "expired_ms",
        "other",
        "container",
        "corrupt",
    ] {
        if state == "corrupt" {
            fs::write(&db, b"corrupt").unwrap();
        } else {
            profile_fixture(&db, state);
        }
        let initial = fs::read(&db).unwrap();
        assert!(login.apply(Action::UseFirefox, None).is_err(), "{state}");
        assert_eq!(fs::read(login.vault.path()).unwrap(), old);
        assert_eq!(fs::read(&db).unwrap(), initial);
        fs::remove_file(&db).unwrap();
    }
    profile_fixture(&db, "active_ms");
    let wal = login.profile.join("cookies.sqlite-wal");
    fs::write(&wal, b"pending").unwrap();
    assert!(login.apply(Action::UseFirefox, None).is_err());
    fs::write(&wal, []).unwrap();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let lock = login.profile.join("parent.lock");
        let _busy = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .share_mode(0)
            .open(lock)
            .unwrap();
        assert!(login.apply(Action::UseFirefox, None).is_err());
        assert_eq!(fs::read(login.vault.path()).unwrap(), old);
    }
    login.apply(Action::UseFirefox, None).unwrap();
    fs::remove_file(&db).unwrap();
    profile_fixture(&db, "expired");
    let mut args = vec![];
    assert!(login.attach(&mut args).is_err());
    assert!(args.is_empty());
}

#[test]
fn firefox_is_limited_to_the_dedicated_profile_and_never_combined_with_a_file() {
    let temp = tempfile::tempdir().unwrap();
    let login = Login::at(&temp.path().join("workspace"), temp.path());
    fs::create_dir_all(&login.profile).unwrap();
    let db = login.profile.join("cookies.sqlite");
    profile_fixture(&db, "active");
    assert_eq!(
        login.apply(Action::UseFirefox, None).unwrap().mode,
        Mode::Firefox
    );
    let mut args = vec!["--no-warnings".into()];
    assert!(login.attach(&mut args).unwrap().is_none());
    assert_eq!(args.len(), 2);
    assert_eq!(args[0], "--cookies-from-browser");
    assert_eq!(
        args[1],
        OsString::from(format!("firefox:{}", login.profile.display()))
    );
    fs::remove_file(&db).unwrap();
    assert!(!login.apply(Action::Status, None).unwrap().available);
    assert!(login.attach(&mut vec![]).is_err());
    let export = temp.path().join("synthetic.txt");
    fs::write(&export, SAMPLE).unwrap();
    choose(&login, Action::Import, export).unwrap();
    let mut file_args = vec![];
    let jar = login.attach(&mut file_args).unwrap().unwrap();
    assert_eq!(file_args.len(), 2);
    assert_eq!(file_args[0], "--cookies");
    drop(jar);
    profile_fixture(&db, "active");
    login.apply(Action::UseFirefox, None).unwrap();
    let mut firefox_args = vec![];
    assert!(login.attach(&mut firefox_args).unwrap().is_none());
    assert_eq!(firefox_args, args);
}

#[test]
fn guest_and_other_sources_cannot_open_the_vault_and_interrupted_jars_are_reaped_selectively() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("workspace");
    let login = Login::new(&root).unwrap();
    let vault = login.vault.path();
    assert!(!vault.starts_with(&root));
    assert!(!vault.exists());
    let export = temp.path().join("export.txt");
    fs::write(&export, SAMPLE).unwrap();
    choose(&login, Action::Import, export.clone()).unwrap();
    let mut options = DownloadOptions::from_settings(&Default::default());
    let mut args = vec![];
    assert!(attach(&options, VIDEO, &mut args).unwrap().is_none());
    options.login_workspace = Some(root);
    for other in [
        "https://www.youtube.com/channel/abc",
        "https://youtube.com.example.test/watch?v=AAAAAAAAAAA",
        "https://b23.tv/abc",
    ] {
        assert!(attach(&options, other, &mut args).unwrap().is_none());
    }
    assert!(args.is_empty());
    let jar = attach(&options, VIDEO, &mut args).unwrap().unwrap();
    fs::remove_file(&vault).unwrap();
    fs::remove_dir(vault.parent().unwrap()).unwrap();
    let orphan = temp.path().join(jar.path().file_name().unwrap());
    fs::write(&orphan, b"orphan").unwrap();
    let unrelated = temp.path().join("vh-unrelated.jar");
    fs::write(&unrelated, b"safe").unwrap();
    file::collect_stale(temp.path()).unwrap();
    assert!(!orphan.exists());
    assert!(unrelated.exists() && export.exists());
}
