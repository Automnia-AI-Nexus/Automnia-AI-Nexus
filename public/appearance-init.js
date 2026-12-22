// Match the saved canvas before loading the renderer, including the startup splash.
try {
  if (JSON.parse(localStorage.getItem('automnia-ui-settings-v1'))?.whiteTheme === true) {
    document.documentElement.dataset.duiTheme = 'white'
  }
} catch { /* Storage may be unavailable. Keep the default appearance. */ }
