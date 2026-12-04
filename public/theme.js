const root = document.documentElement
root.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
root.style.setProperty('--hud', localStorage.getItem('hud') || '#00e5ff')
root.dataset.side = localStorage.getItem('side') || 'open'
