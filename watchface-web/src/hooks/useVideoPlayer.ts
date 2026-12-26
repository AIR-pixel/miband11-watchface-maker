import { useEffect, useRef, useState } from 'react';
import type { MediaAsset } from '../domain/types';

interface VideoPlayerOptions {
  playing: boolean;
  start: number;
  duration: number;
}

/**
 * 管理一个本地 <video> 元素：按 [start, start + duration) 区间循环播放。
 * 模拟器与裁剪舞台各自持有一个实例，素材永不上传。
 */
export function useVideoPlayer(asset: MediaAsset | null, options: VideoPlayerOptions) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [ready, setReady] = useState(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const url = asset?.kind === 'video' ? asset.url : null;
  const totalDuration = asset?.duration ?? 0;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) {
      setReady(false);
      return;
    }

    let disposed = false;
    setReady(false);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    const playIfNeeded = () => {
      if (disposed) return;
      if (optionsRef.current.playing) {
        void video.play().catch(() => {});
      }
    };

    const handleLoaded = () => {
      if (disposed) return;
      const start = Math.max(0, Math.min(optionsRef.current.start, Math.max(0, totalDuration - 0.02)));
      try {
        video.currentTime = start;
      } catch {
        // 元数据未完全就绪时忽略，canplay 会再次触发播放
      }
      setReady(true);
      playIfNeeded();
    };

    video.addEventListener('loadedmetadata', handleLoaded);
    video.addEventListener('canplay', playIfNeeded);
    video.src = url;
    video.load();

    return () => {
      disposed = true;
      video.removeEventListener('loadedmetadata', handleLoaded);
      video.removeEventListener('canplay', playIfNeeded);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [url, totalDuration]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !ready || !url) return;

    const { playing, start, duration } = options;
    if (!playing) {
      video.pause();
      try {
        video.currentTime = start;
      } catch {
        // 忽略尚未完成 seek 的瞬时状态
      }
      return;
    }

    const end = start + duration;
    if (video.currentTime < start - 0.05 || video.currentTime > end - 0.02) {
      try {
        video.currentTime = start;
      } catch {
        // 忽略
      }
    }
    void video.play().catch(() => {});
  }, [ready, url, options.playing, options.start, options.duration]);

  useEffect(() => {
    if (!ready || !url || !options.playing) return;

    let raf = 0;
    const tick = () => {
      const video = videoRef.current;
      if (video) {
        const { start, duration } = optionsRef.current;
        const end = start + duration;
        if (video.ended || video.currentTime >= end - 0.025 || video.currentTime < start - 0.08) {
          try {
            video.currentTime = start;
          } catch {
            // 忽略
          }
        }
        if (video.paused) {
          void video.play().catch(() => {});
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready, url, options.playing]);

  return { videoRef, ready };
}
