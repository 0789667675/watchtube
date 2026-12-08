import type { StudioChannel } from './studioApi';

interface StudioChannelSelectProps {
  channels: StudioChannel[];
  value: string;
  onChange: (channelId: string) => void;
  id?: string;
  disabled?: boolean;
}

export function StudioChannelSelect({
  channels,
  value,
  onChange,
  id = 'studio-channel-select',
  disabled = false,
}: StudioChannelSelectProps) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
      Channel
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled || channels.length === 0}
        className="min-w-44 rounded-control border border-border bg-surface-light px-3 py-2 text-sm dark:bg-surface-dark"
      >
        {channels.map((channel) => (
          <option key={channel.id} value={channel.id}>
            {channel.name} (@{channel.handle.replace(/^@/, '')})
          </option>
        ))}
      </select>
    </label>
  );
}
