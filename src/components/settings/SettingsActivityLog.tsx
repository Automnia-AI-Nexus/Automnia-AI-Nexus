import {
  CHANNEL_ACTIVITY_RETENTION_OPTIONS,
  saveChannelActivitySettings,
  useChannelActivitySettings,
} from './channelActivitySettings'

export function SettingsActivityLog() {
  const channelActivitySettings = useChannelActivitySettings()

  return (
    <div className="dui-settings-section" id="settings-section-logs" role="tabpanel">
      <section className="dui-channel-activity-preferences" aria-labelledby="channel-activity-preferences-title">
        <div className="dui-channel-activity-preferences__copy">
          <span>Recent activity</span>
          <strong id="channel-activity-preferences-title">Activity history</strong>
          <p>Choose the message page size in Monitor. Older messages stay available through history navigation.</p>
        </div>
        <div className="dui-channel-activity-preferences__controls">
          <label>
            <span><strong>Telegram work updates</strong><small>Show active agents and tool names in Channel traffic</small></span>
            <input type="checkbox" checked={channelActivitySettings.telegramProgress === true}
              onChange={event => saveChannelActivitySettings({ ...channelActivitySettings, telegramProgress: event.target.checked })} />
          </label>
          <label>
            <span><strong>Messages per page</strong><small>Search and browse across all saved pages</small></span>
            <select
              value={channelActivitySettings.autoTrim ? channelActivitySettings.retentionLimit : 100}
              onChange={(event) => saveChannelActivitySettings({
                ...channelActivitySettings,
                retentionLimit: Number(event.target.value) as typeof channelActivitySettings.retentionLimit,
                autoTrim: true,
              })}
            >
              {CHANNEL_ACTIVITY_RETENTION_OPTIONS.map((option) => <option key={option} value={option}>{option} messages per page</option>)}
            </select>
          </label>
        </div>
      </section>
    </div>
  )
}

export default SettingsActivityLog
