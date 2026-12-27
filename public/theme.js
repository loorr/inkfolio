// 在第一帧之前定好深浅色，避免深色主题下先闪一下浅色底。设置由 App.tsx 同步过来。
(() => {
  let theme = null
  try {
    theme = localStorage.getItem('theme')
  } catch { /* 读不到就跟随系统 */ }
  if (theme !== 'dark' && theme !== 'light') theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = theme
})()
