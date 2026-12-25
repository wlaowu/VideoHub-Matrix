use super::*;
use crate::publisher::publication::cleanup;

impl AiPacking {
    pub(super) fn generate_source_cleanup(
        &self,
        store: &Workspace,
        draft: PublicationDraft,
        regenerate: bool,
        stop: &AtomicBool,
        retry_key: Option<&str>,
    ) -> Result<PublicationDraft> {
        let source = cleanup::source(&draft.input)?;
        if draft.state == PublicationState::Ready && !regenerate {
            return Ok(draft);
        }
        if draft.profile.ai_intro && draft.input.facts.trim().chars().count() < 30 {
            return Err(invalid(
                "生成剧情导语需要至少30字真实剧情依据，请补充后再生成。",
            ));
        }
        let active = self.ensure_role(store, AiRole::Text, stop)?;
        let connection = &active.connection;
        let previous = store.publication_request(&draft.id)?;
        let prompt_version = previous
            .as_ref()
            .filter(|request| !regenerate || request.pending())
            .map(|request| request.prompt_version)
            .unwrap_or(6);
        let legacy = prompt_version == 3;
        if !legacy {
            crate::publisher::publication::replacement::channel_url(&draft.input)?;
        }
        let instructions = match prompt_version {
            3 => cleanup::INSTRUCTIONS.to_string(),
            4 => crate::publisher::publication::replacement::INSTRUCTIONS.to_string(),
            5 => format!(
                "{}\n{}",
                crate::publisher::publication::replacement::INSTRUCTIONS,
                crate::publisher::publication::replacement::HOMEPAGE_INSTRUCTIONS
            ),
            6 => format!(
                "{}\n{}\n{}",
                crate::publisher::publication::replacement::INSTRUCTIONS,
                crate::publisher::publication::replacement::HOMEPAGE_INSTRUCTIONS,
                crate::publisher::publication::replacement::PROJECTION_INSTRUCTIONS
            ),
            _ => return Err(invalid("未知的文字处理请求版本，请更新客户端后继续。")),
        };
        let mut payload = json!({"model":active.model,"max_output_tokens":8000,"instructions":instructions,
            "input":serde_json::to_string(&json!({"title":source.title,"description":source.description,"keywords":source.tags,
                "sourceId":source.source_id,"resourceId":draft.input.source_id,"sourceChannel":source.channel,"sourceChannelUrl":source.channel_url,"sourceIdentity":source.identity,
                "targetChannel":draft.input.channel_name,"targetChannelId":draft.input.channel_id,"facts":draft.input.facts,"genre":draft.input.genre,
                "rewriteTitle":draft.profile.ai_title,"writeIntro":draft.profile.ai_intro,"suggestTags":draft.profile.ai_tags,"tagTarget":draft.profile.tag_target}))?});
        if prompt_version == 6 {
            let mut input: Value =
                serde_json::from_str(payload["input"].as_str().unwrap_or_default())?;
            input["cleanupProjectionVersion"] = json!(1);
            payload["input"] = json!(serde_json::to_string(&input)?);
        }
        if !draft.input.theater.is_zh() {
            let instructions = payload["instructions"].as_str().unwrap_or_default();
            payload["instructions"] = json!(format!(
                "{instructions} Target theater: English. Use natural English for all newly written narration, titles and tags. Keep genuine source credits verbatim."
            ));
        }
        let fingerprint = digest(
            format!(
                "{}:{}/responses{}",
                match prompt_version {
                    3 => "source-cleanup-v2-prompt3",
                    4 => "source-cleanup-v3-prompt4",
                    5 => "source-cleanup-v3-prompt5",
                    _ => "source-cleanup-v3-prompt6",
                },
                store.ai_request_base(&connection.base_url)?,
                python_json(&payload, false)
            )
            .as_bytes(),
        );
        let previous_key = previous.as_ref().map(|r| r.key.clone());
        let payload = chat::payload(&active, payload);
        let fingerprint = if active.custom().is_some() {
            digest(
                python_json(
                    &json!([fingerprint, chat::route_identity(&active), &payload]),
                    false,
                )
                .as_bytes(),
            )
        } else {
            fingerprint
        };
        let mut request = match previous {
            Some(r) if r.pending() => {
                if r.fingerprint != fingerprint {
                    return Err(invalid(
                        "上次AI结果尚未确认，请恢复原输入、模型和地址后继续原请求。",
                    ));
                }
                r
            }
            Some(r) if !regenerate && !r.can_continue(store)? => {
                if r.cleanup_result.is_none() {
                    let error = invalid(
                        "上次AI结果不可用，请显式重新生成或手动核对，普通继续不会另建付费请求。",
                    );
                    store.mutate_publication(&draft.id, draft.revision, |current| {
                        current.state = PublicationState::Attention;
                        current.message = error.message.clone();
                        Ok(())
                    })?;
                    return Err(error);
                }
                r
            }
            _ => {
                if !regenerate
                    && let Some(cached) = store.cleanup_cached_request(&fingerprint, &draft)?
                {
                    cached
                } else {
                    PublicationRequest {
                        ai_preset: active.preset,
                        cleanup_result: None,
                        prompt_version,
                        key: new_id(),
                        fingerprint,
                        payload,
                        complete: false,
                        response: None,
                        ..Default::default()
                    }
                }
            }
        };
        let grant = &active.grant;
        self.verify_license_session(store, grant.as_ref())?;
        let draft = store.mutate_publication(&draft.id, draft.revision, |d| {
            d.state = PublicationState::Generating;
            d.cleanup_reviewed = None;
            d.message = "正在识别来源宣传并核对目标频道替换".into();
            Ok(())
        })?;
        store.start_draft_text(
            &draft,
            &mut request,
            previous_key.as_deref(),
            retry_key,
            stop,
        )?;
        let result = (|| {
            let result = if let Some(result) = request.cleanup_result.clone() {
                result
            } else {
                let body=self.call_channel(store,&active,super::super::super::billing::Generation {
                    task:&draft.id,operation:"title",phase:"asset",format:if request.prompt_version == 3 { crate::publisher::billing::TextFormat::SourceCleanupV2(json!({"title":draft.profile.ai_title,"intro":draft.profile.ai_intro,"tags":draft.profile.ai_tags})) } else { crate::publisher::billing::TextFormat::SourceCleanupV3(json!({"title":draft.profile.ai_title,"intro":draft.profile.ai_intro,"tags":draft.profile.ai_tags})) },payload:&request.payload,reference:None,request_id:&request.key,
                },stop);
                let body = capture_text_receipt(
                    store,
                    &draft.id,
                    &mut request,
                    body,
                    retry_key.is_some(),
                )?;
                let parsed = generated_json::<CleanupResult>(&body).and_then(|result| {
                    if !draft.input.theater.is_zh() {
                        use crate::publisher::publication::english;
                        if draft.profile.ai_title {
                            english::text(&result.content.title)?;
                        }
                        if draft.profile.ai_intro {
                            english::text(&result.content.body)?;
                        }
                        for tag in &result.content.hashtags {
                            english::text(tag)?;
                        }
                    }
                    if result.report.version
                        != if request.prompt_version == 3 {
                            None
                        } else {
                            Some(3)
                        }
                    {
                        return Err(invalid(
                            "AI报告版本与本次请求不一致，请核对后显式重新生成。",
                        ));
                    }
                    if request.prompt_version == 6 {
                        crate::publisher::publication::replacement::project(
                            &draft.input,
                            &draft.profile,
                            result,
                        )
                    } else {
                        Ok(result)
                    }
                });
                finish_text_response(&mut request, &parsed);
                request.cleanup_result = parsed.as_ref().ok().cloned();
                store.update_draft_text_receipt(&draft.id, &request)?;
                parsed.map_err(|e| local_rule_rejected(text_error_id(e, &request)))?
            };
            cleanup::validate_result(&draft.input, &result)?;
            cleanup::validate_minimal(&draft.input, &draft.profile, &result)?;
            let content = match build(&draft.input, &draft.profile, Some(&result.content)) {
                Ok(content) => content,
                Err(error) => {
                    return store.mutate_publication(&draft.id, draft.revision, |current| {
                        let mut report = result.report;
                        report.needs_review = true;
                        current.cleanup = Some(report);
                        current.content = result.content;
                        current.state = PublicationState::Attention;
                        current.message = error.message;
                        Ok(())
                    });
                }
            };
            self.verify_license_session(store, grant.as_ref())?;
            if stop.load(Ordering::SeqCst) {
                return Err(crate::publisher::media::cancelled());
            }
            let mut residuals = if result.report.version == Some(3) {
                crate::publisher::publication::replacement::residuals(&draft.input, &result)
            } else {
                cleanup::residuals(&draft.input, &result.content, true)
            };
            residuals.extend(cleanup::residuals(&draft.input, &content, false));
            residuals.sort();
            residuals.dedup();
            store.mutate_publication(&draft.id, draft.revision, |current| {
                let mut report = result.report;
                report.needs_review |= !residuals.is_empty();
                current.state = if report.needs_review {
                    PublicationState::Attention
                } else {
                    PublicationState::Ready
                };
                current.message = if report.needs_review {
                    format!("处理结果需要人工检查。{}", residuals.join(" "))
                } else {
                    String::new()
                };
                let notice = crate::publisher::publication::topic_budget_notice(&current.input);
                if !notice.is_empty() {
                    current.message.push_str(notice);
                }
                current.content = content;
                current.cleanup = Some(report);
                Ok(())
            })
        })();
        let result = with_text_id(result, &request.upstream_request_id);
        if let Err(error) = &result {
            record_text_failure(store, &draft, error)?;
        }
        result
    }
}
