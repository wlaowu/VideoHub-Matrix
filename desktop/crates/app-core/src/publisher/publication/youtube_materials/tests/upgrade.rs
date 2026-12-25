use super::*;

#[test]
fn frozen_v13_and_v5_requests() {
    use crate::{legacy_json::python_json, publisher::compatibility::digest};
    let mut hashes = Vec::new();
    for (theater, words) in [
        (Theater::Zh, "舊扇揭冤情"),
        (Theater::En, "One Groom\nTwo Brides"),
    ] {
        let mut d = draft(theater);
        for policy in [CoverBadgePolicy::Auto, CoverBadgePolicy::None] {
            d.profile.cover_badge_policy = Some(policy);
            let text = text_payload(&d, "test", 13).unwrap();
            hashes.push(digest(python_json(&text, false).as_bytes()));
            let mut data = sample();
            data["visual_style"] = json!("suspense");
            data["layout"] = json!("split");
            data["cover_headline"] = json!(words);
            if !theater.is_zh() {
                data["title"] = json!("She Brings the Album to Their Wedding");
                data["plot_summary"] = json!("Two portraits share a date.");
                data["hashtags"] = json!(["Wedding"]);
                data["keywords"] = json!(["Wedding mystery"]);
            }
            let result = serde_json::from_value::<Materials>(data)
                .unwrap()
                .apply(&d, 13)
                .unwrap();
            d.cover_prompt = result.cover_prompt;
            d.overlay_text = result.overlay_text;
            hashes.push(digest(render(&result.content).as_bytes()));
            for reference in [true, false] {
                let prompt = cover_prompt_with_mode(&d, reference, 5, "1536x1024").unwrap();
                hashes.push(digest(prompt.as_bytes()));
            }
        }
    }
    assert_eq!(
        hashes,
        [
            "6c0920bd315d7c725006d230fbca42ac7dfb815034a4e5f396a852fc4181ddbd",
            "9aa77fabcb58f89e1e8d862e9ab4a5848249bbe705c9903107bd5f4d0e28f34b",
            "d439a00682f5aba3ab3a8314f13c71100188ec9cdae287d046ebe2e996e7bc1b",
            "911410c745cd63bfb690968e189cef86c069369f5fe5076b746178e3ee19df48",
            "5141568f7ec0bf9165b05ca06629910781d4bcb74693c66782639cf18a4758fb",
            "9aa77fabcb58f89e1e8d862e9ab4a5848249bbe705c9903107bd5f4d0e28f34b",
            "2d4dd0e5243248a99740a43c3d921d00d5c41d0d17ee536a1db1c8a6fd30a94f",
            "08a57d7bb5887f24604040d67dafb92b9be36a6aef1ad4a065fc6f2a561ab865",
            "4bd0f714c2d51b9c022e9b9c196f4695959a664378a663456cfde72cd87dbc33",
            "788a0ae39c7113fd1008e1b6c1d78ccc6e6c93be14935a5ec6429dac1e9f1c20",
            "2309abb29cb702cdd85ca3d1b1bcd06eb3f9ff9e2aa82496a83f3336e16b06b2",
            "85e09e9e3ee37ec73f85c730c4dc085021fb85f7026a9777430ae95aed4a95a6",
            "a7b6322a5f493ecd790089395b31822f9637e047a22803a28210dc88bf4dfee6",
            "788a0ae39c7113fd1008e1b6c1d78ccc6e6c93be14935a5ec6429dac1e9f1c20",
            "c098238740235b193f6f92052a2c4c741ed86fa46a71bbd91486caa152d7d3ec",
            "caba64c85ae8f99d2d9cb28caa6f56db703cd10dcf5b5fa29d76d2ff31bf98db"
        ]
    );
}

#[test]
fn v14_limits_and_placement_are_separate() {
    let mut d = draft(Theater::En);
    d.profile.cover_badge_policy = Some(CoverBadgePolicy::None);
    let v = text_payload(&d, "model", 14).unwrap();
    let s = v["instructions"].as_str().unwrap();
    assert!(s.contains("87 characters") && s.contains("placeholder"));
    assert!(!s.contains("TOP-LEFT SAFE ZONE") && !s.contains("{title_budget}"));
}

#[test]
fn v14_single_column_joins_line_breaks_in_both_stages() {
    let mut d = draft(Theater::Zh);
    let mut data = sample();
    data["cover_headline"] = json!("舊扇\n揭冤情");
    data["visual_style"] = json!("palace");
    data["layout"] = json!("vertical");
    let result = serde_json::from_value::<Materials>(data)
        .unwrap()
        .apply(&d, 14)
        .unwrap();
    assert_eq!(result.overlay_text.as_deref(), Some("舊扇揭冤情"));
    d.cover_prompt = result.cover_prompt;
    d.overlay_text = result.overlay_text;
    let prompt = cover_prompt_with_mode(&d, true, 6, "1536x1024").unwrap();
    assert!(prompt.contains("vertical column on the right") && prompt.contains("舊扇揭冤情"));
}

fn apply(d: &PublicationDraft, v: Value) -> Result<CleanupResult> {
    serde_json::from_value::<Materials>(v).unwrap().apply(d, 14)
}

fn english_sample() -> Value {
    json!({"title":"A Second Wedding on the Same Day","track":"female_romance",
        "plot_summary":"Two albums reveal the same groom.","cover_badge":"HOT",
        "keywords":["Wedding","DramaBox","戒指"],"hashtags":["Wedding","#Rings","婚禮"],
        "cover_headline":"One Groom & Two Brides!", "cover_scene_prompt":"The bride sees the matching date."})
}

#[test]
fn v14_questions_follow_all_eight_tracks_and_are_counted_once() {
    for theater in [Theater::En, Theater::Zh] {
        for track in [
            "male_counterattack",
            "female_romance",
            "ancient_intrigue",
            "fantasy_animation",
        ] {
            let d = draft(theater);
            let mut v = if theater.is_zh() {
                sample()
            } else {
                english_sample()
            };
            v["track"] = json!(track);
            let result = apply(&d, v).unwrap();
            let (_, question, _) =
                youtube_templates::template(theater, serde_json::from_value(json!(track)).unwrap());
            let body = render(&result.content);
            assert_eq!(body.matches(question).count(), 1);
            assert_eq!(
                body.matches(if theater.is_zh() {
                    "評論區告訴我"
                } else {
                    "Tell us in the comments"
                })
                .count(),
                1
            );
            assert!(body.len() <= 4900);
        }
    }
}

#[test]
fn v14_numbers_are_grounded_and_invalid_individual_tags_do_not_discard_copy() {
    let mut d = draft(Theater::En);
    d.input.source_metadata.as_mut().unwrap().description =
        Some("1 groom, 2 brides in 1983. The contract lasts 3 years.".into());
    for raw in [
        "Mr. Vance's Secret",
        "1 Groom, 2 Brides",
        "One Groom & Two Brides!",
        "His Secret Second Wife...",
        "She Left Him Ten Years Ago",
        "Back to 1983",
        "The Alpha’s Bride",
        "He Has 3 Years",
    ] {
        let mut v = english_sample();
        v["cover_headline"] = json!(raw);
        let result = apply(&d, v).unwrap();
        let title = result.overlay_text.as_ref().unwrap();
        assert!(title.lines().count() <= 2 && !title.contains(['.', '&', '!']));
        d.overlay_text = result.overlay_text;
        d.cover_prompt = result.cover_prompt;
        let image = cover_prompt_with_mode(&d, false, 6, "1024x576").unwrap();
        assert!(image.ends_with(&format!("{}\n", d.overlay_text.as_ref().unwrap())));
        assert!(!image.contains("reference image"));
        assert!(
            !result
                .content
                .keywords
                .iter()
                .any(|s| s.contains("DramaBox") || s.chars().any(han))
        );
    }
    for bad in [
        "One 1984 Wedding",
        "Two 0003 Brides",
        "1 2",
        "The--Boss Returns",
        "Boss123 Returns",
        "A B C D E F G",
        "An Unbelievably Lengthy Title",
        "Reel-Short Returns",
    ] {
        let mut v = english_sample();
        v["cover_headline"] = json!(bad);
        assert!(apply(&d, v).is_err(), "{bad}");
    }
    let mut d = draft(Theater::Zh);
    d.input.source_metadata.as_mut().unwrap().description =
        Some("1983 年失聯，3年後帶著100億回家。".into());
    let mut v = sample();
    v["keywords"] = json!(["4K", "CP", "BOSS", "紅果短劇", "家族秘密", "CEO"]);
    v["hashtags"] = json!(["#CP", "愛 情", "親情", "#DramaBox"]);
    for raw in ["重回1983", "離婚3年後", "100億的祕密", "她重回1983改寫命運"] {
        v["cover_headline"] = json!(raw);
        let r = apply(&d, v.clone()).unwrap();
        assert!(r.content.hashtags.contains(&"親情".into()) && r.content.hashtags.len() >= 3);
        assert_eq!(r.content.keywords, ["家族祕密", "CEO"]);
        assert!(
            !r.content
                .keywords
                .iter()
                .any(|s| matches!(s.as_str(), "CP" | "4K" | "紅果短劇" | "BOSS"))
        );
        if raw.contains("1983") {
            assert!(r.overlay_text.unwrap().contains("1983"));
        }
    }
    for raw in ["重回1984", "離婚9年後", "3年又3年", "20260年後", "紅果短劇"] {
        v["cover_headline"] = json!(raw);
        assert!(apply(&d, v.clone()).is_err(), "{raw}");
    }
}

#[test]
fn v14_no_layout_leak_across_styles_and_canvases() {
    for style in [
        "suspense",
        "revenge",
        "wealth",
        "romance",
        "comeback",
        "family",
        "palace",
        "cultivation",
        "period",
        "survival",
        "supernatural",
        "auto",
    ] {
        let mut d = draft(Theater::Zh);
        let mut v = sample();
        v["visual_style"] = json!(style);
        v["layout"] = json!("split");
        let r = apply(&d, v.clone()).unwrap();
        let split = matches!(
            style,
            "suspense" | "revenge" | "wealth" | "romance" | "comeback"
        );
        assert_eq!(r.cover_prompt.unwrap().contains(" split\n"), split);
        v["layout"] = json!("auto");
        let r = apply(&d, v.clone()).unwrap();
        assert_eq!(
            r.cover_prompt.as_ref().unwrap().contains(" vertical\n"),
            matches!(style, "palace" | "period" | "cultivation")
        );
        d.overlay_text = r.overlay_text;
        d.cover_prompt = r.cover_prompt;
        for (size, expected) in [
            ("1536x1024", "bottom 18%"),
            ("1920x1080", "already 16:9"),
            ("2K", "inscribed 16:9"),
        ] {
            for reference in [true, false] {
                let s = cover_prompt_with_mode(&d, reference, 6, size).unwrap();
                assert!(s.contains(expected) && !s.contains("Poster V6:"));
                assert_eq!(s.contains("reference image"), reference);
                assert_eq!(s.contains("24% width by 27%"), size == "1536x1024");
                assert_eq!(s.matches("舊信藏真相").count(), 1);
            }
        }
    }
    let mut v = english_sample();
    v["layout"] = json!("vertical");
    v["visual_style"] = json!("palace");
    assert!(
        !apply(&draft(Theater::En), v)
            .unwrap()
            .cover_prompt
            .unwrap()
            .contains(" vertical\n")
    );
}

#[test]
fn v14_does_not_turn_source_promotions_into_stories() {
    let d = draft(Theater::En);
    for field in [
        "title",
        "plot_summary",
        "cover_scene_prompt",
        "cover_headline",
    ] {
        for tag in [
            "ＤｒａｍａＢｏｘ",
            "@site",
            "Reel-Short",
            "reelslink.com",
            "加入微信號",
            "https://example.test",
        ] {
            let mut v = english_sample();
            v[field] = json!(format!("A secret from {tag}"));
            assert!(apply(&d, v).is_err(), "{field} {tag}");
        }
    }
}

#[test]
fn frozen_v14_and_v6_requests() {
    use crate::{legacy_json::python_json, publisher::compatibility::digest};
    let mut hashes = Vec::new();
    for (theater, words) in [
        (Theater::Zh, "舊扇揭冤情"),
        (Theater::En, "One Groom\nTwo Brides"),
    ] {
        let mut d = draft(theater);
        for policy in [CoverBadgePolicy::Auto, CoverBadgePolicy::None] {
            d.profile.cover_badge_policy = Some(policy);
            let text = text_payload(&d, "test", 14).unwrap();
            hashes.push(digest(python_json(&text, false).as_bytes()));
            let mut data = sample();
            data["visual_style"] = json!("suspense");
            data["layout"] = json!("split");
            data["cover_headline"] = json!(words);
            if !theater.is_zh() {
                data["title"] = json!("She Brings the Album to Their Wedding");
                data["plot_summary"] = json!("Two portraits share a date.");
                data["hashtags"] = json!(["Wedding"]);
                data["keywords"] = json!(["Wedding mystery"]);
            }
            let result = serde_json::from_value::<Materials>(data)
                .unwrap()
                .apply(&d, 14)
                .unwrap();
            d.cover_prompt = result.cover_prompt;
            d.overlay_text = result.overlay_text;
            hashes.push(digest(render(&result.content).as_bytes()));
            for reference in [true, false] {
                let prompt = cover_prompt_with_mode(&d, reference, 6, "1536x1024").unwrap();
                hashes.push(digest(prompt.as_bytes()));
            }
        }
    }
    assert_eq!(
        hashes,
        [
            "a1c8363cbe356343d2fc29fd0549433eb81fbc2a52c49e5cfbfb294611084140",
            "b789303ed568ae873f74591394c47735e239943e848d5a928c6f142e4db5bd98",
            "1c966edaa9d9a126620eaeb12d5086e14010b773dc403923af2eab6765760b71",
            "4a773d53cd9ab2295d2d71be1feea07af8e1675346e6d03b026ba4f730bc7ba1",
            "d888fe8128f80d171833042ce39a9e2bc38395de26cc86bcc2f3313a723bf22d",
            "b789303ed568ae873f74591394c47735e239943e848d5a928c6f142e4db5bd98",
            "fb5200106e351fdee454bf502971b57837b187313d12c8df396b16d19297ee1f",
            "edf152044330efcd5aa9573414c8adb7702e3589dbf2c5bf1d7d7d6b30eaa33a",
            "c001384b5f375bbabf60e1090f1fbbc6bd17d2221b4f6287aa411cb62a3e7f60",
            "b1be04fd129653c66eca4a8454ae751dac518c4eb1871458ad9f28aea8b82f49",
            "69f97acdaafb0d1d4b5bfe3bad9621635d0931ef8e0d2c7187605ec2332565d1",
            "3a75731b9d977f1cdbf06c3d6ac0f0d65cb1e8b78911857e26167b5bf18a7a3b",
            "5f4b1876222b089c111f43b08e412b8c8047505c91693fb590bd7d67298415e1",
            "b1be04fd129653c66eca4a8454ae751dac518c4eb1871458ad9f28aea8b82f49",
            "628d332fffe190d7da8aa8256b9a738fc5e20f092d7dcc23392c46a3ac8e1570",
            "b04086f2034f9ac3b82c4d7ca8c702f62bc27606dc5a1855abffa349320dc5fa"
        ]
    );
}

#[test]
fn frozen_v15_and_v7_requests() {
    use crate::{legacy_json::python_json, publisher::compatibility::digest};
    let mut hashes = Vec::new();
    for (theater, words) in [
        (Theater::Zh, "舊扇揭冤情"),
        (Theater::En, "Her Groom\nHis Bride"),
    ] {
        let mut d = draft(theater);
        for policy in [CoverBadgePolicy::Auto, CoverBadgePolicy::None] {
            d.profile.cover_badge_policy = Some(policy);
            let text = text_payload(&d, "test", 15).unwrap();
            hashes.push(digest(python_json(&text, false).as_bytes()));
            let mut data = sample();
            data["visual_style"] = json!("suspense");
            data["layout"] = json!("split");
            data["cover_headline"] = json!(words);
            if !theater.is_zh() {
                data["title"] = json!("She Brings the Album to Their Wedding");
                data["plot_summary"] = json!("Two portraits share a date.");
                data["hashtags"] = json!(["Wedding"]);
                data["keywords"] = json!(["Wedding mystery"]);
            }
            let result = serde_json::from_value::<Materials>(data)
                .unwrap()
                .apply(&d, 15)
                .unwrap();
            d.cover_prompt = result.cover_prompt;
            d.overlay_text = result.overlay_text;
            hashes.push(digest(render(&result.content).as_bytes()));
            for reference in [true, false] {
                let prompt = cover_prompt_with_mode(&d, reference, 7, "1536x1024").unwrap();
                hashes.push(digest(prompt.as_bytes()));
            }
        }
    }
    assert_eq!(
        hashes,
        [
            "f5e22633139cf612806d7e9293b80811461b3859f9831161fa04ffa89ab04178",
            "b789303ed568ae873f74591394c47735e239943e848d5a928c6f142e4db5bd98",
            "21a798913a2dcbdffef7bed9e638dde29b5c667c82cbe21301d0a103cb0a8fc6",
            "20328a97fc876c9338887a6776a268b1e9d304a1d0054bd03c55c1496ab6b325",
            "f80a6a00f5f60b13ba253428554d3a0c93ed8eb002f8f225fca395a57bda7ccd",
            "b789303ed568ae873f74591394c47735e239943e848d5a928c6f142e4db5bd98",
            "1982f8f1d161c26328cc68c325cf6404ae6929d96617c2d5a7d6cebb1361f639",
            "7b0101e931fc838f863ab6e143e570d738feb88f4c94d2881ae501f2994d04e8",
            "d3e8102ad8c9d06689750c23c8f64af557a89d869ae8c5a62bb819f8eca030be",
            "b1be04fd129653c66eca4a8454ae751dac518c4eb1871458ad9f28aea8b82f49",
            "d7e5fa14886ca6c8dd2648f0cdf34e344e4188bb69d48552bfabd3ff5fc11aab",
            "f4d1b856f17cfff977c72b597e90a461d6702fb87489efd7570965d3aacba084",
            "9ce9d7bb381c7cf4984e70566903882e855aef95360aaa6d756a5dbd6141eff4",
            "b1be04fd129653c66eca4a8454ae751dac518c4eb1871458ad9f28aea8b82f49",
            "77b3c301b33c682e9e2a51529824b107f838034d245ec602a932303526f0fd4c",
            "1eed7fb544e9d8116309cd2194e59963734aa09ae4ae245ee7e48494d38e0050"
        ]
    );
}

#[test]
fn v16_keeps_the_two_beats_even_for_short_palace_titles() {
    let mut d = draft(Theater::Zh);
    for (words, layout, expected) in [
        ("王爺退\n將軍追", "auto", "Two lines"),
        ("王爺退\n將軍追", "vertical", "Two lines"),
        ("單手扛石獅", "auto", "Vertical title"),
        ("單手扛石獅", "left", "Single line"),
    ] {
        let mut v = sample();
        v["visual_style"] = json!("palace");
        v["layout"] = json!(layout);
        v["cover_headline"] = json!(words);
        let apply_at = |version| {
            serde_json::from_value::<Materials>(v.clone())
                .unwrap()
                .apply(&d, version)
                .unwrap()
        };
        let old = apply_at(15);
        assert_eq!(old.overlay_text.unwrap(), words.replace('\n', ""));
        let r = apply_at(PROMPT_VERSION);
        assert_eq!(r.overlay_text.as_deref(), Some(words));
        d.overlay_text = r.overlay_text;
        d.cover_prompt = r.cover_prompt;
        assert_eq!(
            frozen_layout(&d) == "vertical",
            expected == "Vertical title"
        );
        let prompt = cover_prompt_with_mode(&d, true, COVER_VERSION, "1536x1024").unwrap();
        assert!(prompt.contains(expected), "{words}");
        assert!(prompt.contains("gilded"));
        assert_eq!(prompt.matches(words).count(), 1);
    }
}

#[test]
fn v16_hooks_survive_both_cover_paths_without_extra_visible_text() {
    for (theater, words, cue) in [
        (Theater::Zh, "失明丈夫\n竟在看手機", "畫面看不見"),
        (Theater::En, "Blind Husband\nReading", "off-screen"),
    ] {
        for policy in [CoverBadgePolicy::None, CoverBadgePolicy::Auto] {
            let mut d = draft(theater);
            d.profile.cover_badge_policy = Some(policy);
            let before = text_payload(&d, "model", 15).unwrap();
            let after = text_payload(&d, "model", PROMPT_VERSION).unwrap();
            assert_eq!(before["text"], after["text"]);
            assert_eq!(before["input"], after["input"]);
            let instructions = after["instructions"].as_str().unwrap();
            assert!(instructions.contains(cue));
            if !theater.is_zh() {
                assert!(instructions.contains("Reviews & Explain"));
            }
            let mut v = if theater.is_zh() {
                sample()
            } else {
                english_sample()
            };
            v["cover_headline"] = json!(words);
            v["visual_style"] = json!("suspense");
            v["layout"] = json!("split");
            let r = serde_json::from_value::<Materials>(v)
                .unwrap()
                .apply(&d, PROMPT_VERSION)
                .unwrap();
            d.cover_badge = r.cover_badge;
            d.overlay_text = r.overlay_text;
            d.cover_prompt = r.cover_prompt;
            assert_eq!(frozen_layout(&d), "split");
            let scene = d.cover_prompt.as_deref().unwrap();
            for prompt in [
                cover_prompt_with_mode(&d, true, COVER_VERSION, "1536x1024").unwrap(),
                cover_prompt_with_mode(&d, false, COVER_VERSION, "1920x1080").unwrap(),
                text_only_cover_prompt(scene, words).unwrap(),
            ] {
                assert_eq!(prompt.matches(words).count(), 1);
                assert!(prompt.contains("Two lines") && prompt.contains("1.5"));
                assert!(prompt.contains("320x180") && prompt.contains("160x90"));
                assert!(prompt.contains("one shared") && prompt.contains("Never draw any badge"));
                assert_eq!(
                    prompt.contains("TOP-LEFT SAFE ZONE"),
                    policy != CoverBadgePolicy::None
                );
                assert!(!prompt.contains('{') && !prompt.contains("Reduce the entire title"));
            }
        }
    }
}

#[test]
fn v16_traditional_hooks_preserve_meaningful_breaks_and_grounded_amounts() {
    let mut d = draft(Theater::Zh);
    for (style, source, words) in [
        (
            "palace",
            "她扛起石獅，攝政王嚇得後退，將軍上前求娶",
            "王爺嚇退\n將軍求娶",
        ),
        (
            "supernatural",
            "她遞出一籃菜，兩個世界的人都要買",
            "一籃菜\n兩界瘋搶",
        ),
        (
            "romance",
            "她簽了三年婚約救家，他等這一天等了多久",
            "婚約三年\n他等了多久",
        ),
        (
            "wealth",
            "她為三千萬答應假結婚，丈夫早已找她多年",
            "她要假結婚\n他找她多年",
        ),
        (
            "survival",
            "屍群逼近，他停下房車收留倖存者",
            "屍群逼近\n他竟停車",
        ),
        (
            "suspense",
            "她照顧失明丈夫五年，照片裡他在看手機",
            "失明丈夫\n竟在看手機",
        ),
    ] {
        d.input.source_metadata.as_mut().unwrap().title = Some(source.into());
        let mut v = sample();
        v["cover_headline"] = json!(words);
        v["visual_style"] = json!(style);
        let result = serde_json::from_value::<Materials>(v)
            .unwrap()
            .apply(&d, PROMPT_VERSION)
            .unwrap();
        assert_eq!(result.overlay_text.unwrap(), traditional(words));
    }
    for rejected in ["照顧十年\n他在看手機", "DramaBox", "他在看手機\n加入微信號"]
    {
        let mut v = sample();
        v["cover_headline"] = json!(rejected);
        assert!(
            serde_json::from_value::<Materials>(v)
                .unwrap()
                .apply(&d, PROMPT_VERSION)
                .is_err()
        );
    }
}

#[test]
fn v8_keeps_the_original_words_on_redraw_and_selects_distinct_style_briefs() {
    let mut d = draft(Theater::En);
    let mut briefs = std::collections::HashSet::new();
    let schema = text_payload(&d, "model", PROMPT_VERSION).unwrap();
    for style in schema["text"]["format"]["schema"]["properties"]["visual_style"]["enum"]
        .as_array()
        .unwrap()
    {
        let mut v = english_sample();
        v["cover_headline"] = json!("Lost Bride");
        v["visual_style"] = style.clone();
        v["layout"] = json!("lower");
        let result = serde_json::from_value::<Materials>(v)
            .unwrap()
            .apply(&d, 15)
            .unwrap();
        d.overlay_text = result.overlay_text;
        d.cover_prompt = result.cover_prompt;
        let old = cover_prompt_with_mode(&d, true, 7, "1536x1024").unwrap();
        let new = cover_prompt_with_mode(&d, true, COVER_VERSION, "1536x1024").unwrap();
        assert!(new.contains("Single line") && new.contains("bottom 18%"));
        assert!(new.ends_with("Lost Bride\n") && old.ends_with("Lost Bride\n"));
        assert!(!new.contains("Poster V7: ") && !new.contains('{'));
        assert!(briefs.insert(new));
    }
    assert_eq!(briefs.len(), 12);
}
