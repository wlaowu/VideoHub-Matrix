import type {
  AutomationChannel,
  AutomationBatch,
  AutomationConfig,
  AutomationSelectionPolicy,
} from '../../../../contracts/resource-automation';

export function batchSelectionConfig(batch: AutomationBatch): AutomationConfig {
  return (
    batch.selection_config ?? {
      channels: [
        ...new Map(
          batch.members.map((member) => [member.target.channel_id, member.target]),
        ).values(),
      ],
    }
  );
}

export const defaultSelectionPolicy: AutomationSelectionPolicy = {
  hot_percent: 60,
  min_duration_seconds: null,
  max_duration_seconds: null,
};

export function selectionConfigKey(config: AutomationConfig) {
  return JSON.stringify({
    selection_defaults: config.selection_defaults ?? defaultSelectionPolicy,
    channels: config.channels.map((channel) => ({
      ...channel,
      selection_override: channel.selection_override ?? null,
    })),
  });
}

export function selectionFor(config: AutomationConfig, channel: AutomationChannel) {
  return channel.selection_override ?? config.selection_defaults ?? defaultSelectionPolicy;
}

export function selectionParts(policy: AutomationSelectionPolicy) {
  const min = policy.min_duration_seconds == null ? null : policy.min_duration_seconds / 60;
  const max = policy.max_duration_seconds == null ? null : policy.max_duration_seconds / 60;
  let duration = '时长不限';
  if (min != null && max != null) duration = `${min}～${max}分钟`;
  else if (min != null) duration = `至少${min}分钟`;
  else if (max != null) duration = `不超过${max}分钟`;
  return { hot: policy.hot_percent, fresh: 100 - policy.hot_percent, duration };
}

export function selectionLabel(policy: AutomationSelectionPolicy) {
  const { hot, fresh, duration } = selectionParts(policy);
  return `热度 ${hot}% / 新片 ${fresh}% · ${duration}`;
}

export function selectionSummary(policies: AutomationSelectionPolicy[]) {
  const first = policies[0] ?? defaultSelectionPolicy;
  return policies.every(
    (policy) =>
      policy.hot_percent === first.hot_percent &&
      policy.min_duration_seconds === first.min_duration_seconds &&
      policy.max_duration_seconds === first.max_duration_seconds,
  )
    ? selectionLabel(first)
    : '各频道独立规则';
}
