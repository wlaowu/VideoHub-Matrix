use super::{
    Materials, Result, Theater, VENDOR_EXAMPLES, Value, brand, han, invalid, json, traditional,
};

pub(super) const ZONE: &str = "TOP-LEFT SAFE ZONE: Reserve the top-left 23% width by 22% height of the final frame for background only. No lettering, faces or focal objects here.";
const MARKER: &str = "\nPoster V5: ";

// Only these local art directions may become instructions. Model-provided scene text stays quoted.
struct Style {
    name: &'static str,
    layouts: &'static [&'static str],
    direction: &'static str,
    display_v8: &'static str,
}

const STYLES: &[Style] = &[
    Style {
        name: "auto",
        layouts: &["lower", "right", "left"],
        direction: "One revealing gesture or look. Draw the accent color from the scene. Bold, clean high-contrast lettering with a restrained dark edge, no unrelated props.",
        display_v8: "Take a color from the decisive prop or costume. Use stout ivory strokes with a deep ink edge and a bold, light-catching accent in that color.",
    },
    Style {
        name: "romance",
        layouts: &["lower", "right"],
        direction: "Link the cast through their gaze. Rose enamel lettering for the relationship, larger sculpted champagne gold for status. Ivory connectors and a single heart-shaped flourish.",
        display_v8: "Link the couple through their gaze. Use pearl-ivory supporting strokes and sweeping raspberry enamel display type with a bright champagne bevel and a plum shadow. Keep even the thinnest stroke substantial.",
    },
    Style {
        name: "revenge",
        layouts: &["right", "lower"],
        direction: "Freeze the decisive gesture against a sharp reaction. Slanted white steel strokes over flame-red and yellow dry brush accents. A fractured edge echoes the emotional break.",
        display_v8: "Hold on the decisive gesture and reaction. Pitch the lettering forward. Set white steel against molten scarlet with a sharp amber edge and a black wedge shadow. End one bold stroke in a clean slash.",
    },
    Style {
        name: "wealth",
        layouts: &["left", "right"],
        direction: "Highlight the contrast between appearances and true identity. A deep emerald field, pearl-white lead-in, engraved gold display lettering, one diamond glint within the swash.",
        display_v8: "Contrast appearance and identity. Pair pearl-white capitals or block strokes with broad engraved gold faces, champagne highlights and emerald sidewalls. Use a single bright glint on a leading edge.",
    },
    Style {
        name: "suspense",
        layouts: &["split", "lower"],
        direction: "Contrast conflicting evidence using cyan and cherry light, a torn paper seam and one electric pulse. Condensed ivory lettering, enlarge the key word in acid yellow with a black edge.",
        display_v8: "Keep the clue in focus. Use tightly cut ivory strokes and a sudden hit of acid yellow for the incriminating detail, with ink-black depth. Echo the angle of the evidence in one sliced terminal.",
    },
    Style {
        name: "supernatural",
        layouts: &["right", "left"],
        direction: "Frame a tense gaze with a violet halo and midnight silhouettes. Strong engraved silver strokes, a pearl-violet flourish, luminous edges, no hairline details.",
        display_v8: "Separate the silhouette with violet light. Forge the key strokes in luminous silver with an amethyst bevel and midnight-violet depth. Contain a fine electric arc within the outer edge.",
    },
    Style {
        name: "palace",
        layouts: &["vertical", "right", "left"],
        direction: "Use courtly silhouettes, rich jade silk and warm light. Bold gilded ink calligraphy, dry brush tips and a single petal trail framing the strokes.",
        display_v8: "Light the silk with warm highlights. Pair ivory ink with broad, gilded brush strokes over a deep cinnabar relief. Vary pressure dramatically, ending in a single short flying brush tip.",
    },
    Style {
        name: "comeback",
        layouts: &["lower", "upper"],
        direction: "Contrast a confident lead with the witnesses' reactions. Silver-white setup, larger scarlet and gold reversal, black extruded shadow and a rising underline.",
        display_v8: "Keep the witnesses' reaction clear. Use a silver-white lead-in and a rising scarlet display with a folded gold rim and thick black depth. Let the final stroke sweep upward.",
    },
    Style {
        name: "cultivation",
        layouts: &["upper", "lower"],
        direction: "Sweeping energy arc follows sword-like golden strokes with navy depth against cobalt and jade. Frame the lead below the arc. Show creatures only when the story requires them.",
        display_v8: "Use cobalt and jade rim light. Draw sword-cut strokes in brilliant gold over deep lapis extrusion. Let a single short arc of energy skim a blade-like terminal, clear of the face.",
    },
    Style {
        name: "family",
        layouts: &["lower", "upper"],
        direction: "Connect the family through play and eye contact, bright warm daylight. Rounded strawberry and lilac candy lettering, thick white keyline, a tiny ribbon heart.",
        display_v8: "Use warm daylight and natural eye contact. Pair cream letters with plump strawberry and lilac enamel forms. A milky rim and berry shadow separate rounded strokes from bright backgrounds.",
    },
    Style {
        name: "period",
        layouts: &["left", "upper"],
        direction: "Sun-warmed nostalgic film grain and faded turquoise. Vermilion dry-brush handwriting against luminous cream space. Keep period details faithful, dates together, no metallic type.",
        display_v8: "Keep the era accurate. Pair cream poster lettering with broad vermilion hand-painted strokes and an offset dark teal print shadow. Preserve dates as a unit. Use matte ink on warm film grain.",
    },
    Style {
        name: "survival",
        layouts: &["upper", "lower"],
        direction: "A diagonal escape line and urgent movement in slate grey light. Heavy distressed type with a single orange warning accent. Do not invent casualties or destruction.",
        display_v8: "Follow the direction of escape. Combine compact bone-white stencil strokes with oversized hazard-orange type over a graphite block shadow. Restrict scuffs to the outer edge. Do not invent destruction.",
    },
];

const LAYOUTS: &[(&str, &str)] = &[
    ("auto", ""),
    (
        "lower",
        "Frame the cast across the upper field. Center the title below their faces and above a visible foreground strip.",
    ),
    (
        "upper",
        "Leave quiet sky or architecture above the ensemble. Center the title high, above the heads and clear of the corners.",
    ),
    (
        "left",
        "Place the title in open space at middle left, faces to the right. Keep all swashes well inside the left margin.",
    ),
    (
        "right",
        "Group the faces on the left. Set the title at middle right, clear of the bottom corner.",
    ),
    (
        "vertical",
        "One single vertical column on the right, read top to bottom. Place faces to the left. End above the player corner.",
    ),
    (
        "split",
        "Juxtapose two supported viewpoints along a diagonal seam, with consistent identities. Use one shared lower-center title.",
    ),
];

pub(super) fn extend_schema(schema: &mut Value) {
    let styles: Vec<_> = STYLES.iter().map(|s| s.name).collect();
    let layouts: Vec<_> = LAYOUTS.iter().map(|(name, _)| *name).collect();
    for (field, names) in [("visual_style", styles), ("layout", layouts)] {
        schema["required"]
            .as_array_mut()
            .expect("materials schema")
            .push(json!(field));
        schema["properties"][field] = json!({"type":"string","enum":names});
    }
}

fn style(name: &str) -> &'static Style {
    STYLES.iter().find(|s| s.name == name).unwrap_or(&STYLES[0])
}

pub(super) fn freeze(m: &Materials, words: &str, id: &str) -> String {
    let style = style(m.visual_style.as_str().unwrap_or_default());
    let layout = layout_for(m, style, words, id, false);
    format!(
        "{}{MARKER}{} {layout}",
        m.cover_scene_prompt.trim(),
        style.name
    )
}

fn layout_for<'a>(
    m: &'a Materials,
    style: &Style,
    words: &str,
    id: &str,
    current: bool,
) -> &'a str {
    let vertical = words.chars().count() <= 6 && words.chars().all(han);
    let requested = m.layout.as_str();
    if current
        && vertical
        && matches!(style.name, "palace" | "period" | "cultivation")
        && matches!(requested, None | Some("auto"))
    {
        return "vertical";
    }
    let fits = |layout: &str| match layout {
        "vertical" => vertical,
        "split" => {
            matches!(style.name, "suspense" | "revenge")
                || (current && matches!(style.name, "romance" | "wealth" | "comeback"))
        }
        "auto" => false,
        _ => LAYOUTS.iter().any(|(name, _)| *name == layout),
    };
    requested.filter(|l| fits(l)).unwrap_or_else(|| {
        // Never invent a second scene when the new brief did not choose a split.
        let options: Vec<_> = style
            .layouts
            .iter()
            .copied()
            .filter(|l| fits(l) && (!current || *l != "split"))
            .collect();
        // Stable across restarts, independently of queue order or language model retries.
        let seed = id.bytes().fold(0u32, |acc, b| {
            acc.wrapping_mul(31).wrapping_add(u32::from(b))
        });
        options[seed as usize % options.len()]
    })
}

fn error() -> super::super::Error {
    invalid("封面标题需为 3–12 个繁中文字（可含原片年份），或 2–5 个英文词且不超过 24 字符。")
}

fn chinese(raw: &str, current: bool) -> Result<String> {
    let normalized = traditional(raw);
    let parts: Vec<_> = normalized
        .split(['\n', '，', '、', '：', '／', '/'])
        .map(|s| s.chars().filter(|c| !c.is_whitespace()).collect::<String>())
        .filter(|s| !s.is_empty())
        .collect();
    let all = parts.concat();
    let n = all.chars().count();
    let digits: String = all.chars().filter(char::is_ascii_digit).collect();
    let digit_counts = if current { 1..=4 } else { 4..=4 };
    if !(3..=12).contains(&n)
        || !all.chars().any(han)
        || !all.chars().all(|c| han(c) || c.is_ascii_digit())
        || (!digits.is_empty() && (!digit_counts.contains(&digits.len()) || !all.contains(&digits)))
    {
        return Err(error());
    }
    if parts.len() == 2
        && parts.iter().all(|s| s.chars().count() <= 7)
        && (digits.is_empty() || parts.iter().any(|s| s.contains(&digits)))
    {
        return Ok(parts.join("\n"));
    }
    if n <= 7 {
        return Ok(all);
    }
    // Prefer a supplied phrase boundary, then balance without splitting the year.
    let mut offset = 0;
    let pauses: Vec<_> = parts
        .iter()
        .map(|part| {
            offset += part.len();
            offset
        })
        .collect();
    let mut out = all;
    let at = out
        .char_indices()
        .enumerate()
        .filter(|(count, (i, _))| {
            *count <= 7
                && n - count <= 7
                && (digits.is_empty() || out[..*i].contains(&digits) || out[*i..].contains(&digits))
        })
        .min_by_key(|(count, (i, _))| (!pauses.contains(i), (2 * count).abs_diff(n)))
        .map(|(_, (i, _))| i)
        .ok_or_else(error)?;
    out.insert(at, '\n');
    Ok(out)
}

fn latin(raw: &str, current: bool) -> Result<String> {
    let lines: Vec<_> = raw
        .split(['\n', ',', '，', '—', '–', '/', '／', ':', '?', '!'])
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect();
    let all = lines.join(" ");
    let words: Vec<_> = all.split_whitespace().collect();
    let (max_words, max_chars) = if current { (6, 26) } else { (5, 24) };
    if !(2..=max_words).contains(&words.len())
        || all.chars().count() > max_chars
        || !all.bytes().any(|c| c.is_ascii_alphabetic())
        || words.iter().any(|word| {
            if current && word.len() <= 4 && word.bytes().all(|c| c.is_ascii_digit()) {
                return false;
            }
            word.split(['-', '\'', '’'])
                .any(|s| s.is_empty() || !s.bytes().all(|c| c.is_ascii_alphabetic()))
        })
    {
        return Err(error());
    }
    if lines.len() == 2 && (!current || lines.iter().all(|s| s.chars().count() <= 16)) {
        return Ok(lines.join("\n"));
    }
    if all.chars().count() <= 14 {
        return Ok(all);
    }
    let index = all
        .match_indices(' ')
        .map(|(i, _)| i)
        .min_by_key(|i| {
            all[..*i]
                .chars()
                .count()
                .abs_diff(all[i + 1..].chars().count())
        })
        .ok_or_else(error)?;
    Ok(format!("{}\n{}", &all[..index], &all[index + 1..]))
}

pub(super) fn headline(theater: Theater, raw: &str) -> Result<String> {
    let text = raw.trim().trim_matches([
        '！', '!', '？', '?', '「', '」', '《', '》', '“', '”', '"', '。', '.', '：', ':',
    ]);
    let value = if theater.is_zh() {
        chinese(text, false)?
    } else {
        latin(text, false)?
    };
    if brand::has_blocked_promo(&value) {
        return Err(error());
    }
    Ok(value)
}

pub(super) fn is_frozen(scene: &str) -> bool {
    scene.contains(MARKER)
}

pub(super) fn prompt(
    theater: Theater,
    badge: bool,
    scene: &str,
    words: &str,
    reference: bool,
    size: &str,
) -> Result<String> {
    let (brief, design) = scene.rsplit_once(MARKER).unwrap_or((scene, "auto lower"));
    let (selected, layout) = design.split_once(' ').unwrap_or(("auto", "lower"));
    let composition = LAYOUTS
        .iter()
        .find(|(name, _)| *name == layout && *name != "auto")
        .map_or(LAYOUTS[1].1, |(_, rule)| *rule);
    let words = headline(theater, words).or_else(|e| {
        // Existing V2–V4 copy can have a longer English hook. Preserve it on a new redraw.
        if scene.contains(MARKER) || brand::has_blocked_promo(words) {
            Err(e)
        } else {
            super::headline(theater, words)
        }
    })?;
    let canvas = match size {
        "1536x1024" => {
            "Extend scenery through the bleed. On 1536x1024 the centered 1536x864 crop retains rows 80 through 943 only."
        }
        "1920x1080" | "1024x576" | "2048x1152" => {
            "The requested canvas is already 16:9. Use the entire canvas."
        }
        _ => {
            "Compose for the centered inscribed 16:9 rectangle. Extend scenery beyond it on any other aspect ratio."
        }
    };
    let cast = if reference {
        "Preserve the reference image cast, wardrobe and medium. Recompose the scene. Remove every overlay and reconstruct clean surfaces."
    } else {
        "Design original characters from the supplied facts and medium. Do not invent relationships, events or dates."
    };
    let zone = if badge { ZONE } else { "" };
    Ok(include_str!("../youtube/legacy-v5/cover-v5.txt")
        .replace("{canvas}", canvas)
        .replace("{cast}", cast)
        .replace("{zone}", zone)
        .replace("{composition}", composition)
        .replace("{style}", style(selected).direction)
        .replace(
            "{language}",
            if theater.is_zh() {
                include_str!("../youtube/legacy-v5/cover-zh.txt").trim()
            } else {
                include_str!("../youtube/legacy-v5/cover-en.txt").trim()
            },
        )
        .replace("{headline}", &words)
        .replace("{vendor_examples}", VENDOR_EXAMPLES.trim())
        .replace("{scene}", &serde_json::to_string(brief)?))
}

const V8_MARKER: &str = "\nPoster V8: ";
const V7_MARKER: &str = "\nPoster V7: ";
const V6_MARKER: &str = "\nPoster V6: ";
pub(super) const V6_ZONE: &str = "Reserve the channel badge corner for post-production.";

pub(super) fn instructions(
    draft: &super::PublicationDraft,
    template: &str,
    current: bool,
) -> String {
    use super::CoverBadgePolicy;
    let zh = draft.input.theater.is_zh();
    let reserved = draft.profile.title_prefix.as_deref().map_or(0, |p| {
        p.chars().count() + usize::from(!(zh && p.ends_with('】')))
    });
    let limit = 100usize.saturating_sub(reserved);
    let budget = if zh {
        format!(
            "程式會另加頻道前綴。正文以 18 至 38 字為佳，硬性上限 {} 字。",
            limit.min(90)
        )
    } else {
        format!(
            "The app handles any prefix. Aim for 45 to {} characters. Strict maximum {limit} characters including spaces.",
            limit.min(78)
        )
    };
    let rule = match (zh, draft.profile.cover_badge_policy.unwrap_or_default()) {
        (true, CoverBadgePolicy::Auto) if current => {
            "只依確切劇情資料。全劇完結用 COMPLETE_ZH，連載中用 ONGOING_ZH，其他用 HOT。程式另核實榜單、時效和熱度，不要猜測。"
        }
        (false, CoverBadgePolicy::Auto) if current => {
            "Use FULL for a confirmed complete movie, FULL_EP for a confirmed full episode and HOT otherwise. A recap is neither. Ranking and freshness require independent verification."
        }
        (true, CoverBadgePolicy::Auto) => {
            "依事實選擇。明確完結用 COMPLETE_ZH，連載用 ONGOING_ZH，新上架用 NEW_ZH，登頂用 TOP_1，引發熱議的反轉用 VIRAL_ZH，高燃衝突用 HOT。沒有依據時不可聲稱新上架、登頂或完結。"
        }
        (false, CoverBadgePolicy::Auto) => {
            "Use FULL for a confirmed complete film, FULL_EP for a confirmed full episode, TOP_1 for a documented number one, NEW for a verified new release, HOT for high emotional stakes. Do not infer release status or ranking from genre."
        }
        (true, _) => "由頻道設定決定，此欄固定回傳 HOT 作為佔位符，不在場景中描述角標。",
        (false, _) => {
            "The channel controls this setting. Return HOT as a placeholder and omit it from the scene."
        }
    };
    template
        .replace("{title_budget}", &budget)
        .replace("{badge_rule}", rule)
}

pub(super) fn clean_words(theater: Theater, raw: &str) -> Result<String> {
    let trimmed = raw
        .trim()
        .trim_matches([
            '！', '!', '？', '?', '「', '」', '《', '》', '“', '”', '"', '。', '.', '：', ':', '…',
            '(', ')', '【', '】', '[', ']',
        ])
        .trim();
    if brand::has_blocked_promo(trimmed) {
        return Err(invalid("封面短句含来源标识或引流信息，请修改。"));
    }
    let words = if theater.is_zh() {
        chinese(
            &trimmed.replace([',', '!', '?', '！', '？', '—'], "，"),
            true,
        )
    } else {
        let text = trimmed.replace('&', " and ");
        let text: String = text
            .split_inclusive(char::is_whitespace)
            .map(|word| match word.trim_end() {
                "Mr." | "Mrs." | "Ms." | "Dr." | "St." => word.replacen('.', "", 1),
                _ => word.to_owned(),
            })
            .collect();
        latin(&text, true)
    }
    .map_err(|_| {
        invalid(if theater.is_zh() {
            "封面短句需为 3–12 个繁中文字，数字须有片源依据。"
        } else {
            "封面短句需为 2–6 个英文词，含空格至多 26 个字符。"
        })
    })?;
    if brand::has_blocked_promo(&words) {
        return Err(invalid("封面短句含来源标识或引流信息，请修改。"));
    }
    Ok(words)
}

pub(super) fn validated_headline(
    theater: Theater,
    raw: &str,
    source: &super::SourceMetadata,
) -> Result<String> {
    let words = clean_words(theater, raw)?;
    for token in words
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
    {
        if ![&source.title, &source.description]
            .into_iter()
            .flatten()
            .any(|s| s.split(|c: char| !c.is_ascii_digit()).any(|n| n == token))
        {
            return Err(invalid(if token.len() == 4 {
                "封面年份缺少来源依据，请核对原片资料。"
            } else {
                "封面数字缺少来源依据，请核对原片资料。"
            }));
        }
    }
    Ok(words)
}

pub(super) fn freeze_modern(m: &Materials, words: &mut String, id: &str, version: u32) -> String {
    let marker = match version {
        super::V6_TEXT_VERSION => V6_MARKER,
        super::V7_TEXT_VERSION => V7_MARKER,
        _ => V8_MARKER,
    };
    let style = style(m.visual_style.as_str().unwrap_or_default());
    // V6/V7 collapsed a short couplet before testing vertical eligibility.
    // Keep their stored layout, but let a V8 line break rule out a single column.
    let joined = words.replace('\n', "");
    let candidate = if version <= super::V7_TEXT_VERSION {
        &joined
    } else {
        &*words
    };
    let layout = layout_for(m, style, candidate, id, true);
    if layout == "vertical" {
        *words = joined;
    }
    format!(
        "{}{marker}{} {layout}",
        m.cover_scene_prompt.trim(),
        style.name
    )
}

const MODERN_POSTERS: [(u32, &str); 3] = [(8, V8_MARKER), (7, V7_MARKER), (6, V6_MARKER)];

pub(super) fn poster_version(scene: &str) -> Option<u32> {
    MODERN_POSTERS
        .iter()
        .find_map(|&(version, marker)| scene.contains(marker).then_some(version))
}

fn lettering(layout: &str, words: &str) -> &'static str {
    if layout == "vertical" {
        "Vertical title. Fill the right column with powerful, closely spaced characters. Enlarge the pivotal character in width and weight. Keep the last character and tail above the player corner."
    } else if words.contains('\n') {
        "Two lines. Make a compact, bold setup on top. Give the lower reveal the widest silhouette. Aim for 1.5 times the setup's letter height on its key word, up to twice when short. Offset the lines slightly, keeping a clean gap between their outlines."
    } else {
        "Single line. Make one key word or connected character group about 1.5 times the height of its neighbors. Keep the supporting words bold on the same baseline. No second line."
    }
}

pub(super) fn modern_prompt(
    theater: Theater,
    badge: bool,
    scene: &str,
    words: &str,
    reference: bool,
    size: &str,
    version: u32,
) -> Result<String> {
    let modern = MODERN_POSTERS
        .iter()
        .filter(|(v, _)| *v <= version)
        .find_map(|(_, marker)| scene.rsplit_once(*marker));
    let (brief, design) = modern
        .or_else(|| scene.rsplit_once(MARKER))
        .unwrap_or((scene, "auto lower"));
    let (selected, layout) = design.split_once(' ').unwrap_or(("auto", "lower"));
    let composition = LAYOUTS
        .iter()
        .find(|(name, _)| *name == layout && *name != "auto")
        .map_or(LAYOUTS[1].1, |(_, rule)| *rule);
    let words = if modern.is_some() {
        clean_words(theater, words)?
    } else {
        // Old copy gets a new cover only on a new generation. Respect its original word budget.
        headline(theater, words).or_else(|e| {
            if brand::has_blocked_promo(words) {
                Err(e)
            } else {
                super::headline(theater, words)
            }
        })?
    };
    let canvas = match size {
        "1536x1024" => {
            "Use the full 1536x1024 canvas. All coordinates refer to this original canvas before the 16:9 crop. Fill the top 11% with background above the hair and the bottom 18% with uninterrupted foreground. Confine all title strokes, outlines, swashes and shadows to x=8% to 92%, y=16% to 82%. Leave the bottom-right area from x=76% and y=75% free of faces and lettering for the player."
        }
        "1920x1080" | "1024x576" | "2048x1152" => {
            "The canvas is already 16:9. Keep all lettering and shadows inside x=7% to 93%, y=8% to 88%. Keep the bottom-right 22% width by 16% height clear for the player."
        }
        _ => {
            "Work inside the centered inscribed 16:9 rectangle. Keep all heads and lettering well inside it with at least 10% breathing room. Keep the bottom-right player corner clear and extend background beyond the crop."
        }
    };
    let zone = match (badge, size) {
        (false, _) => "",
        (true, "1536x1024") => {
            "TOP-LEFT SAFE ZONE: Keep the top-left 24% width by 27% height of the original canvas clear of people, props and lettering."
        }
        _ => {
            "TOP-LEFT SAFE ZONE: Keep the top-left 23% width by 22% height of the visible frame clear of people, props and lettering."
        }
    };
    let cast = if reference {
        "Keep the cast, clothing and medium of the reference image. Recompose the story. Never paste or miniaturize the reference poster on a screen, in a photo or on a prop."
    } else {
        "Create original characters from the described facts. Keep any specified animation style. If no medium is known use cinematic live action. Do not invent events or relationships."
    };
    let language = match (version, theater.is_zh()) {
        (8, true) => include_str!("../youtube/cover-zh.txt"),
        (8, false) => include_str!("../youtube/cover-en.txt"),
        (7, true) => include_str!("../youtube/legacy-v7/cover-zh.txt"),
        (7, false) => include_str!("../youtube/legacy-v7/cover-en.txt"),
        (6, true) => include_str!("../youtube/legacy-v6/cover-zh.txt"),
        (6, false) => include_str!("../youtube/legacy-v6/cover-en.txt"),
        _ => return Err(invalid("封面模板版本不受支持。")),
    };
    let style = style(selected);
    let (template, vendors, direction) = match version {
        8 => (
            include_str!("../youtube/cover-v8.txt"),
            super::CURRENT_VENDORS,
            style.display_v8,
        ),
        7 => (
            include_str!("../youtube/cover-v7.txt"),
            super::V7_VENDORS,
            style.direction,
        ),
        _ => (
            include_str!("../youtube/legacy-v6/cover-v6.txt"),
            include_str!("../youtube/legacy-v6/vendor-examples.txt"),
            style.direction,
        ),
    };
    Ok(template
        .replace("{canvas}", canvas)
        .replace("{zone}", zone)
        .replace("{cast}", cast)
        .replace("{composition}", composition)
        .replace("{style}", direction)
        .replace("{lettering}", lettering(layout, &words))
        .replace("{language}", language.trim())
        .replace("{headline}", &words)
        .replace("{vendor_examples}", vendors.trim())
        .replace("{scene}", &serde_json::to_string(brief)?))
}
