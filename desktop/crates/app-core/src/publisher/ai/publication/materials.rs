use super::*;
use crate::publisher::publication::materials::{self, MaterialTextResult};
use crate::publisher::publication::{cleanup, youtube_materials};

impl AiPacking {
    pub(super) fn generate_materials(
        &self,
        store: &Workspace,
        draft: PublicationDraft,
        regenerate: bool,
        reference: Option<&[u8]>,
        stop: &AtomicBool,
        retry_key: Option<&str>,
    ) -> Result<PublicationDraft> {
        let mode = draft
            .profile
            .material_mode
            .ok_or_else(|| invalid("请先选择素材处理模式。"))?;
        let youtube = store
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner);
        if draft.state == PublicationState::Ready && !regenerate {
            if youtube {
                return Ok(draft);
            }
            let content = materials::compose(&draft.input, &draft.profile, Some(&draft.content))?;
            if content.keywords != draft.content.keywords || content.title != draft.content.title {
                return store.mutate_publication(&draft.id, draft.revision, |current| {
                    let reviewed = current.cleanup_reviewed.as_deref()
                        == Some(cleanup::review_fingerprint(current)?.as_str());
                    current.content = content;
                    if reviewed {
                        current.cleanup_reviewed = Some(cleanup::review_fingerprint(current)?);
                    }
                    current.message = "标题与关键词已按保存配置整理，原资料保留。".into();
                    Ok(())
                });
            }
            return Ok(draft);
        }
        let previous = store.publication_request(&draft.id)?;
        // An image retry must preserve the completed text and its manual review.
        if !regenerate
            && mode == MaterialMode::AiRegenerate
            && draft.cover_request.is_some()
            && draft.cleanup.is_some()
            && previous
                .as_ref()
                .is_some_and(|request| request.complete && request.cleanup_result.is_some())
        {
            return Ok(draft);
        }
        let active = self.ensure_role(store, AiRole::Text, stop)?;
        let reference = reference.filter(|_| active.vision);
        if mode == MaterialMode::AiRegenerate
            && active.vision
            && reference.is_none()
            && image::uses_reference(store, AiRole::Image)?
        {
            return Err(invalid(
                "AI重新生成需要原海报，请重试读取或手动补充参考图。",
            ));
        }
        let source = cleanup::source(&draft.input)?;
        let connection = &active.connection;
        let image_hash = reference.map(digest);
        let mut payload = json!({
            "model": active.model, "max_output_tokens":8000, "store":false,
            "instructions":materials::INSTRUCTIONS,
            "input":serde_json::to_string(&json!({
                "version":1,"mode":mode,"sourceId":source.source_id,
                "title":source.title,"description":source.description,
                "segments":materials::source_segments(&draft.input,source.description.as_deref().unwrap_or_default()),
                "sourceChannel":source.channel,"sourceIdentity":source.identity,
                "targetChannel":draft.input.channel_name,"targetChannelId":draft.input.channel_id,
                "targetChannelUrl":crate::publisher::publication::replacement::channel_url(&draft.input)?,
                "facts":draft.input.facts,"genre":draft.input.genre,"imageHash":image_hash,
                "preferences":if mode == MaterialMode::AiRegenerate { draft.profile.generation_notes.as_deref().unwrap_or_default() } else { "" }
            }))?
        });
        if mode == MaterialMode::AiRegenerate
            && let Some(prefix) = &draft.profile.title_prefix
        {
            payload["instructions"] = json!(format!(
                "{}\n视频名称仅生成正文，不添加MULTISUB或【已完结】等格式开头。正文最多{}字，程序会统一添加用户选定的固定开头。",
                materials::INSTRUCTIONS,
                99 - prefix.trim().chars().count()
            ));
        }
        if draft.input.automation_policy == Some(1) {
            payload["instructions"] = json!(format!(
                "{}\n自动批次策略v1。所有署名、引用和来源推广都由你作终态判断。必要的作品署名和事实引用保留原文；来源频道推广、品牌和无依据的授权声明删除；混合片段以replace保留真实剧情及必要署名。不要返回review，不要把不确定性转交人工。不得编造权属。",
                payload["instructions"].as_str().unwrap_or_default()
            ));
        }
        let english = !draft.input.theater.is_zh();
        if english {
            use crate::publisher::publication::english::*;
            let mut instruction = format!(
                "{CLEAN_INSTRUCTIONS} {COPY_INSTRUCTIONS} The mode-specific null fields for reuse_source take precedence."
            );
            if draft.input.automation_policy == Some(1) {
                instruction
                    .push_str(" Resolve all edits now. Never return review in automatic mode.");
            }
            if let Some(prefix) = &draft.profile.title_prefix {
                instruction.push_str(&format!(
                    " Omit the fixed title prefix. The title body budget is {} characters.",
                    99 - prefix.chars().count()
                ));
            }
            payload["instructions"] = json!(instruction);
        }
        let fingerprint = digest(
            format!(
                "material-modes-v1:{}/responses{}",
                store.ai_request_base(&connection.base_url)?,
                python_json(&payload, false)
            )
            .as_bytes(),
        );
        // Keep the existing request fingerprint and any stored payload stable on retry.
        // A new direct relay request needs the same response shape as the Publisher path.
        payload["text"] = json!({ "format": {
            "type": "json_schema",
            "name": "publication_materials",
            "strict": true,
            "schema": {
                "type": "object",
                "additionalProperties": false,
                "required": ["edits", "title", "description", "cover_prompt"],
                "properties": {
                    "edits": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": false,
                            "required": ["segment", "action", "replacement"],
                            "properties": {
                                "segment": {"type": "string"},
                                "action": {"type": "string", "enum": ["remove", "replace", "review"]},
                                "replacement": {"type": ["string", "null"]}
                            }
                        }
                    },
                    "title": {"type": ["string", "null"]},
                    "description": {"type": ["string", "null"]},
                    "cover_prompt": {"type": ["string", "null"]}
                }
            }
        }});
        if english {
            let schema = &mut payload["text"]["format"]["schema"];
            for key in ["hashtags", "keywords"] {
                schema["properties"][key] = json!({"type":"array","items":{"type":"string"}});
            }
            schema["properties"]["overlay_text"] = json!({"type":["string","null"]});
            schema["required"] = json!([
                "edits",
                "title",
                "description",
                "cover_prompt",
                "overlay_text",
                "hashtags",
                "keywords"
            ]);
            payload["text"]["format"]["name"] = json!("english_materials_v1");
        }
        // Pending and cached receipts remain readable with the protocol that created them.
        let youtube_version = (youtube && mode == MaterialMode::AiRegenerate)
            .then(|| {
                previous
                    .as_ref()
                    .filter(|request| request.pending() || !regenerate)
                    .map_or(youtube_materials::PROMPT_VERSION, |request| {
                        request.prompt_version
                    })
            })
            .filter(|version| {
                matches!(
                    *version,
                    youtube_materials::V2_TEXT_VERSION
                        | youtube_materials::V3_TEXT_VERSION
                        | youtube_materials::V4_TEXT_VERSION
                        | youtube_materials::V5_TEXT_VERSION
                        | youtube_materials::V6_TEXT_VERSION
                        | youtube_materials::V7_TEXT_VERSION
                        | youtube_materials::PROMPT_VERSION
                )
            });
        let fingerprint = if let Some(version) = youtube_version {
            payload = youtube_materials::text_payload(&draft, &active.model, version)?;
            let contract = if version == youtube_materials::V2_TEXT_VERSION {
                "youtube-materials-v2"
            } else if version == youtube_materials::PROMPT_VERSION {
                "youtube-materials-v7"
            } else if version == youtube_materials::V7_TEXT_VERSION {
                "youtube-materials-v6"
            } else if version == youtube_materials::V6_TEXT_VERSION {
                "youtube-materials-v5"
            } else if version == youtube_materials::V5_TEXT_VERSION {
                "youtube-materials-v4"
            } else {
                "youtube-materials-v3"
            };
            digest(
                format!(
                    "{contract}:{}/responses{}:{}:{}:{}",
                    store.ai_request_base(&connection.base_url)?,
                    python_json(&payload, false),
                    image_hash.as_deref().unwrap_or_default(),
                    draft.input.source_id,
                    draft.profile.title_prefix.as_deref().unwrap_or_default()
                )
                .as_bytes(),
            )
        } else {
            fingerprint
        };
        let payload = chat::payload(&active, payload);
        let fingerprint = if active.custom().is_some() {
            digest(
                python_json(
                    &json!([
                        "chat-materials-v1",
                        chat::route_identity(&active),
                        &payload,
                        image_hash,
                        draft.input.source_id,
                        draft.profile.title_prefix,
                    ]),
                    false,
                )
                .as_bytes(),
            )
        } else {
            fingerprint
        };
        let previous_key = previous.as_ref().map(|request| request.key.clone());
        if draft.cover_request.as_ref().is_some_and(|request| {
            matches!(
                request.state,
                RequestState::Pending | RequestState::Received
            )
        }) {
            return Err(invalid("海报原请求尚未核对，请先继续已有成果。"));
        }
        let mut request = match previous {
            Some(previous) if previous.pending() => {
                if previous.fingerprint != fingerprint {
                    return Err(invalid("原请求尚未核对，请恢复原资料、海报和模型后继续。"));
                }
                previous
            }
            Some(previous) if !regenerate && previous.cleanup_result.is_some() => {
                if previous.fingerprint != fingerprint {
                    return Err(invalid("素材或配置已变化，请明确重新生成。"));
                }
                previous
            }
            Some(previous) if !regenerate && !previous.can_continue(store)? => {
                return Err(invalid(
                    "上次处理已失败，请选择重新处理，或手动编辑并确认成品。",
                ));
            }
            _ => match (!regenerate)
                .then(|| store.cleanup_cached_request(&fingerprint, &draft))
                .transpose()?
                .flatten()
            {
                Some(cached) => cached,
                None => PublicationRequest {
                    ai_preset: active.preset,
                    cleanup_result: None,
                    prompt_version: youtube_version.unwrap_or(
                        if draft.input.automation_policy.is_some() {
                            8
                        } else {
                            7
                        },
                    ),
                    key: new_id(),
                    fingerprint,
                    payload,
                    complete: false,
                    response: None,
                    ..Default::default()
                },
            },
        };
        let grant = &active.grant;
        if !youtube && mode == MaterialMode::AiRegenerate {
            self.ensure_image(store, stop)?;
        }
        self.verify_license_session(store, grant.as_ref())?;
        let draft = store.mutate_publication(&draft.id, draft.revision, |current| {
            current.state = PublicationState::Generating;
            current.cleanup_reviewed = None;
            current.message = match mode {
                MaterialMode::ReuseSource => "正在检查原简介中的来源宣传",
                MaterialMode::AiRegenerate if active.vision => {
                    "正在参考原海报、名称和简介生成新内容"
                }
                MaterialMode::AiRegenerate => "正在参考原片名称和简介生成新内容",
            }
            .into();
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
            let mut result = if let Some(cached) = request.cleanup_result.clone() {
                cached
            } else {
                let body = self.call_channel(
                    store,
                    &active,
                    super::super::super::billing::Generation {
                        task: &draft.id,
                        operation: "title",
                        phase: "asset",
                        format: match mode {
                            MaterialMode::ReuseSource => {
                                super::super::super::billing::TextFormat::SourceDescription
                            }
                            MaterialMode::AiRegenerate => {
                                super::super::super::billing::TextFormat::SourceMaterials
                            }
                        },
                        payload: &request.payload,
                        reference: reference.map(|bytes| AiImageReference {
                            bytes,
                            filename: "source-poster.jpg",
                        }),
                        request_id: &request.key,
                    },
                    stop,
                );
                let body = capture_text_receipt(
                    store,
                    &draft.id,
                    &mut request,
                    body,
                    retry_key.is_some(),
                )?;
                let parsed = if let Some(version) = youtube_version {
                    material_response::<youtube_materials::Materials>(&body)
                        .map_err(|_| {
                            invalid("模型返回的素材结构不符合要求，请手动编辑或明确重新生成。")
                        })
                        .and_then(|value| value.apply(&draft, version))
                } else if english {
                    material_response::<materials::EnglishMaterial>(&body)
                        .and_then(|value| value.apply(&draft.input, mode))
                } else {
                    material_response::<MaterialTextResult>(&body)
                        .and_then(|value| materials::result(&draft.input, mode, value))
                };
                if let Some(version) =
                    youtube_version.filter(|v| *v >= youtube_materials::V7_TEXT_VERSION)
                {
                    let mut event =
                        crate::diagnostic_events::Event::new("publisher", "material_validation");
                    event.data = serde_json::json!({"version":version,"accepted":parsed.is_ok()});
                    crate::diagnostic_events::emit(event);
                }
                finish_text_response(&mut request, &parsed);
                request.cleanup_result = parsed.as_ref().ok().cloned();
                store.update_draft_text_receipt(&draft.id, &request)?;
                parsed.map_err(|e| local_rule_rejected(text_error_id(e, &request)))?
            };
            if result.description_state == Some(DescriptionState::Cleaned)
                && result.content.body.trim().is_empty()
            {
                result.content.body.clear();
                result.description_state = Some(DescriptionState::Empty);
            }
            let content = if youtube_version.is_some() {
                result.content
            } else {
                materials::compose(&draft.input, &draft.profile, Some(&result.content))?
            };
            self.verify_license_session(store, grant.as_ref())?;
            if stop.load(Ordering::SeqCst) {
                return Err(crate::publisher::media::cancelled());
            }
            store.mutate_publication(&draft.id, draft.revision, |current| {
                current.state = if result.report.needs_review {
                    PublicationState::Attention
                } else {
                    PublicationState::Ready
                };
                current.message = if result.report.needs_review {
                    "简介中有需要判断的署名或引用，请查看并确认。".into()
                } else {
                    String::new()
                };
                let notice = crate::publisher::publication::topic_budget_notice(&current.input);
                if !notice.is_empty() {
                    current.message.push_str(notice);
                }
                current.content = content;
                current.cleanup = Some(result.report);
                current.overlay_text = result.overlay_text;
                current.cover_badge = result.cover_badge;
                current.cover_prompt = result.cover_prompt;
                current.description_state = result.description_state;
                if youtube_version.is_some() {
                    current.cleanup_reviewed = Some(cleanup::review_fingerprint(current)?);
                }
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

fn material_response<T: serde::de::DeserializeOwned>(body: &Value) -> Result<T> {
    if body["output"].as_array().into_iter().flatten().any(|item| {
        item["content"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|part| part["type"] == "refusal")
    }) {
        return Err(invalid(
            "模型未生成这份素材。可切换到「沿用原素材」，或手动编辑后确认。",
        ));
    }
    generated_json(body).map_err(|_| {
        invalid("模型返回的素材结构不符合要求。可重新生成，或切换到「沿用原素材」后直接采用。")
    })
}
