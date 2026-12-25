use super::youtube_materials::Track;
use crate::publisher::Theater;

pub(super) fn template(
    theater: Theater,
    track: Track,
) -> (&'static str, &'static str, &'static str) {
    use Track::*;
    let content = match (theater, track) {
        (Theater::Zh, MaleCounterattack) => include_str!("youtube/male_counterattack-zh.txt"),
        (Theater::Zh, FemaleRomance) => include_str!("youtube/female_romance-zh.txt"),
        (Theater::Zh, AncientIntrigue) => include_str!("youtube/ancient_intrigue-zh.txt"),
        (Theater::Zh, FantasyAnimation) => include_str!("youtube/fantasy_animation-zh.txt"),
        (Theater::En, MaleCounterattack) => include_str!("youtube/male_counterattack-en.txt"),
        (Theater::En, FemaleRomance) => include_str!("youtube/female_romance-en.txt"),
        (Theater::En, AncientIntrigue) => include_str!("youtube/ancient_intrigue-en.txt"),
        (Theater::En, FantasyAnimation) => include_str!("youtube/fantasy_animation-en.txt"),
    };
    let welcome = if theater.is_zh() {
        include_str!("youtube/welcome-zh.txt")
    } else {
        include_str!("youtube/welcome-en.txt")
    };
    let (question, keywords) = content
        .split_once('\n')
        .expect("template includes question and SEO");
    (welcome.trim(), question, keywords.trim())
}

pub(super) fn with_question(welcome: &str, theater: Theater, question: &str) -> String {
    // Replace the final CTA as a unit before interpolating any channel data.
    let intro = welcome
        .rsplit_once('\n')
        .map_or(welcome, |(intro, _)| intro);
    if theater.is_zh() {
        format!("{intro}\n評論區告訴我：{question}趕緊留言，一起討論！🔥")
    } else {
        format!("{intro}\nTell us in the comments: {question} Let's discuss below! 🔥")
    }
}

/// Remove complete trailing SEO terms while preserving the Chinese and English rows.
pub(super) fn append_seo(body: &mut String, matrix: &str, budget: usize) {
    for (index, line) in matrix.lines().enumerate() {
        let separator = if line.contains('，') { "，" } else { ", " };
        let mut row = String::new();
        for term in line.split(['，', ',']).map(str::trim) {
            let join = if row.is_empty() { "" } else { separator };
            if body.len() + 2 + row.len() + join.len() + term.len() > budget {
                break;
            }
            row.push_str(join);
            row.push_str(term);
        }
        if !row.is_empty() {
            body.push_str(if index == 0 { "\n\n" } else { "\n" });
            body.push_str(&row);
        }
    }
}
