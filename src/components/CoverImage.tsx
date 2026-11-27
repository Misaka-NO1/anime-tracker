// ===== 封面图：支持低清占位图无缝渐进切换到高清图 + 加载失败自动重试 =====

import { useEffect, useRef, useState } from 'react'
import { ImageOff } from 'lucide-react'
import { cn } from '@/lib/utils'

interface Props {
  src?: string
  /** 已缓存的低清/中等尺寸占位图：在高清 src 加载完成前先秒显，避免白屏闪烁 */
  placeholderSrc?: string
  alt: string
  className?: string
  /** 弹窗等首屏可见区域传 true，跳过懒加载立即请求 */
  eager?: boolean
}

/** 重试间隔：1s / 3s / 8s，之后放弃 */
const RETRY_DELAYS = [1000, 3000, 8000]

export function CoverImage({ src, placeholderSrc, alt, className, eager = false }: Props) {
  const [prevSrc, setPrevSrc] = useState(src)
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  // 切换图片（翻页/换条目）时同步重置状态，避免在 effect 里触发二次渲染
  if (prevSrc !== src) {
    setPrevSrc(src)
    setRetry(0)
    setFailed(false)
    setLoaded(false)
  }

  useEffect(() => {
    return () => window.clearTimeout(timer.current)
  }, [src])

  const hasPlaceholder = Boolean(placeholderSrc && placeholderSrc !== src)

  // 如果图片已在浏览器内存中命中缓存，挂载时通过 ref 回调直接标记为已加载
  const handleImgRef = (el: HTMLImageElement | null) => {
    if (el && el.complete && el.naturalWidth > 0 && !loaded) {
      setLoaded(true)
    }
  }

  const handleError = () => {
    if (retry < RETRY_DELAYS.length) {
      timer.current = window.setTimeout(() => setRetry((r) => r + 1), RETRY_DELAYS[retry])
    } else {
      setFailed(true)
    }
  }

  if (!src || (failed && !hasPlaceholder)) {
    return (
      <div
        className={cn(
          'flex items-center justify-center bg-gradient-to-br from-muted to-muted/60 text-muted-foreground',
          className,
        )}
      >
        <ImageOff className="size-8 opacity-50" />
      </div>
    )
  }

  // 有低清占位图时：底层先 0 延迟渲染已缓存封面，上层高清图加载完成后无缝覆盖
  if (hasPlaceholder) {
    return (
      <div className={cn('relative overflow-hidden bg-muted/40', className)}>
        <img
          src={placeholderSrc}
          alt={alt}
          loading="eager"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
        {!failed && (
          <img
            ref={handleImgRef}
            key={`${src}#${retry}`}
            src={src}
            alt={alt}
            loading={eager ? 'eager' : 'lazy'}
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            onError={handleError}
            className={cn(
              'absolute inset-0 h-full w-full object-cover transition-opacity duration-200',
              loaded ? 'opacity-100' : 'opacity-0',
            )}
          />
        )}
      </div>
    )
  }

  return (
    <img
      // key 带重试次数：失败后强制重新挂载 img，发起新的网络请求
      key={`${src}#${retry}`}
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      referrerPolicy="no-referrer"
      onError={handleError}
      className={cn('object-cover', className)}
    />
  )
}
