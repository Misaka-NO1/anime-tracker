import { useEffect, useState } from 'react'
import { onBackgroundChange, resolveColorScheme } from '@/lib/background'

// 响应用户主题偏好（跟随系统 / 浅色 / 深色）以及系统亮暗色变化。
// 供 React 侧（Toaster、背景遮罩、设置页滑杆等）保持同步。
export function useColorScheme(): 'light' | 'dark' {
  const [scheme, setScheme] = useState<'light' | 'dark'>(() => resolveColorScheme())

  useEffect(() => {
    const sync = () => setScheme(resolveColorScheme())
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', sync)
    const off = onBackgroundChange(sync)
    return () => {
      mq.removeEventListener('change', sync)
      off()
    }
  }, [])

  return scheme
}
