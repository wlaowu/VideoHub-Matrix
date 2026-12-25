use super::*;
fn apply(d: &PublicationDraft, v: Value) -> Result<CleanupResult> {
    serde_json::from_value::<Materials>(v).unwrap().apply(d, 15)
}
fn english() -> Value {
    json!({"title":"The Wedding Album Falls Open","plot_summary":"Her husband hides a secret.","cover_headline":"His Hidden Past","track":"female_romance","cover_badge":"TOP_1","keywords":["Wedding","Short Max"],"hashtags":["Romance","ShortMax"],"cover_scene_prompt":"Her hand trembles as the album opens."})
}
#[test]
fn v15_repairs_only_safe_english_headlines_before_freezing_the_image_request() {
    let d = draft(Theater::En);
    for (raw, expected) in [
        ("The Billionaire’s Lost Bride", "Billionaire’s Lost Bride"),
        ("She Did Not Know His Secret", "She Didn't Know His Secret"),
        ("**His Secret… Her Revenge**", "His Secret Her Revenge"),
        ("Bride’s Revenge | His Fall", "Bride’s Revenge His Fall"),
        ("He Is Not The Man I Loved", "He Isn't The Man I Loved"),
        ("She Won’t Leave", "She Won’t Leave"),
        ("SHE DID NOT KNOW HIS SECRET", "SHE DIDN'T KNOW HIS SECRET"),
    ] {
        let mut v = english();
        v["cover_headline"] = json!(raw);
        let result = apply(&d, v).unwrap_or_else(|e| panic!("{raw} {e}"));
        let words = result.overlay_text.unwrap();
        assert_eq!(words.replace('\n', " "), expected);
        assert!(words.chars().count() <= 26 && words.lines().count() <= 2);
        assert_eq!(
            result.content.title,
            apply(&d, english()).unwrap().content.title
        );
    }
    for raw in [
        "She Did Not Marry 9 Brides",
        "The DramaBox Billionaire’s Bride",
        "Secret | t.me/ad",
        "Billionaire",
        "A B C D E F G",
        "A Million Secrets From A Life No One Knows",
        "Never leave https://bad.example",
    ] {
        let mut v = english();
        v["cover_headline"] = json!(raw);
        assert!(apply(&d, v).is_err(), "{raw}");
    }
}

#[test]
fn v15_currency_time_and_people_require_the_same_unit() {
    for (zh, source, words, allowed) in [
        (true, "結婚三年，帶著百億歸來", "結婚3年", true),
        (true, "結婚三年，帶著百億歸來", "帶著100億歸來", true),
        (true, "十年前失蹤案", "10年冤情", true),
        (true, "EP 3｜2025/01/10", "結婚3年", false),
        (true, "她賺了三億", "結婚三年", false),
        (true, "1983 年的信", "重回1984", false),
        (true, "1983 年的信", "重回1983", true),
        (
            false,
            "Married three years ago, one groom and two brides",
            "1 Groom 2 Brides",
            true,
        ),
        (false, "Three years ago", "Married 3 Years", true),
        (false, "EP 1-80 2K HD", "1 Groom 2 Brides", false),
        (false, "One groom and two brides", "Two Grooms", false),
        (false, "The secret of 1999", "Back to 1999", true),
        (false, "2 wives", "2 Years Gone", false),
        (false, "2025-02-04", "Back to 2025", false),
        (false, "EP 3", "EP 3 Returns", false),
        (true, "三年後回家", "失蹤03年", false),
    ] {
        let mut d = draft(if zh { Theater::Zh } else { Theater::En });
        d.input.source_metadata.as_mut().unwrap().title = Some(source.into());
        let mut v = if zh { sample() } else { english() };
        v["cover_headline"] = json!(words);
        assert_eq!(apply(&d, v).is_ok(), allowed, "{source} / {words}");
    }
}
#[test]
fn v15_repairs_prose_without_permitting_links_or_contact_instructions() {
    let d = draft(Theater::En);
    for phrase in [
        "An urgent telegram arrived.",
        "She read a WeChat message.",
        "His WhatsApp notification lit up.",
        "Her WhatsApp rang.",
        "She trusted him.Me too.",
        "The crowd gasped.VIP guests fled.",
        "He was on top.Top officials froze.",
    ] {
        let mut v = english();
        v["plot_summary"] = json!(phrase);
        v["cover_scene_prompt"] = json!(phrase);
        let r = apply(&d, v).unwrap();
        assert!(!brand::has_blocked_promo(
            r.content.body.split_once("\n\n").unwrap().0
        ));
        assert_eq!(r.content.keywords, ["Wedding"]);
    }
    for phrase in [
        "A telegram channel",
        "Contact us on Telegram",
        "Contact her via an urgent telegram",
        "Join t.me/x",
        "bit.ly",
        "Visit him.Me",
        "Short Max",
        "ReelShort",
        "ＤｒａｍａＢｏｘ",
        "a tele\u{200b}gram account",
        "on top.Top/path",
        "Join her WeChat message group",
    ] {
        let mut v = english();
        v["cover_scene_prompt"] = json!(phrase);
        assert!(apply(&d, v).is_err(), "{phrase}");
    }
    for phrase in [
        "小紅果然沒有說謊。",
        "他把紅果放進籃子。",
        "他眼疾手快，手裡的信沒有掉。",
    ] {
        let mut v = sample();
        v["plot_summary"] = json!(phrase);
        assert!(apply(&draft(Theater::Zh), v).is_ok(), "{phrase}");
    }
    for s in [
        "紅果短劇",
        "小紅果然來自紅果",
        "快手",
        "买红果回家，加微信号",
    ] {
        let mut v = sample();
        v["plot_summary"] = json!(s);
        assert!(apply(&draft(Theater::Zh), v).is_err());
    }
}
#[test]
fn v15_frozen_evidence_beats_unverified_rank_and_recap_labels() {
    use CoverBadge::*;
    for (title, expected) in [
        ("The Last Letter", Hot),
        ("[Full Movie] The Last Letter", Full),
        ("FULL EPISODE | Broken Ring", FullEp),
        ("FULL MOVIE Reviews & Explain | Su marido mintió", Hot),
        ("Full movie recap", Hot),
    ] {
        let mut d = draft(Theater::En);
        d.input.source_metadata.as_mut().unwrap().title = Some(title.into());
        let r = apply(&d, english()).unwrap();
        assert_eq!(r.cover_badge, Some(expected), "{title}");
        d.profile.cover_badge_policy = Some(CoverBadgePolicy::Top1);
        assert_eq!(apply(&d, english()).unwrap().cover_badge, Some(Top1));
        d.profile.cover_badge_policy = Some(CoverBadgePolicy::None);
        assert!(apply(&d, english()).unwrap().cover_badge.is_none());
    }
    for (title, expected) in [
        ("【已完结】她的信", CompleteZh),
        ("連載中 | 她的信", OngoingZh),
    ] {
        let mut d = draft(Theater::Zh);
        d.input.source_metadata.as_mut().unwrap().title = Some(title.into());
        assert_eq!(apply(&d, sample()).unwrap().cover_badge, Some(expected));
    }
}
