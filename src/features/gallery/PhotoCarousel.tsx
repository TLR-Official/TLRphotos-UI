/**
 * 照片轮播图组件
 * V4.16.0：优先展示审核端设置的精品图（GET /photos/featured）；
 * 图库暂无精品图时后端自动回退为综合热度最高的作品，接口不可用时回退到最新照片；
 * 支持自动播放、左右切换、指示点跳转，点击单张幻灯片跳转至对应照片详情页。
 * 移动端（≤768px）改为横滑 Snap 滚动卡片（不自动播放、无箭头/指示点），桌面端轮播逻辑不变。
 */
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PhotoListItem } from './types';
import { usePhotos } from '../../shared/PhotosContext';
import { getFeaturedPhotos } from '../../api/photos';
import { useIsMobile } from '../../shared/useIsMobile';
import { getPreferences } from '../../utils/preferences';
import { CachedImage } from '../../components/CachedImage';

/** 轮播图单张幻灯片 props */
interface CarouselSlideProps {
  photo: PhotoListItem;
  isActive: boolean;
  onClick: () => void;
  theme: 'dark' | 'light';
}

/**
 * 单张轮播幻灯片
 * 通过 isActive 控制透明度与缩放实现淡入淡出过渡；底部叠加标题与标签。
 */
function CarouselSlide({ photo, isActive, onClick }: Omit<CarouselSlideProps, 'theme'>) {
  return (
    <div
      onClick={onClick}
      className={`absolute inset-0 transition-all duration-500 ease-in-out cursor-pointer ${
        isActive ? 'opacity-100 scale-100' : 'opacity-0 scale-95 pointer-events-none'
      }`}
    >
      <div className="relative h-full w-full rounded-2xl overflow-hidden shadow-xl">
        <CachedImage
          src={photo.thumbnail_path}
          alt={photo.title}
          className="h-full w-full object-cover"
        />
        <div className="absolute bottom-0 left-0 right-0 p-6 bg-gradient-to-t from-black/80 via-black/40 to-transparent">
          {photo.is_featured === 1 && (
            <span className="mb-2 inline-flex items-center rounded-full bg-amber-400/95 px-3 py-1 text-xs font-semibold text-amber-950">
              精品图
            </span>
          )}
          <h2 className="text-2xl font-bold text-white mb-2 drop-shadow-lg" style={{ color: 'white' }}>{photo.title}</h2>
          <div className="flex flex-wrap items-center gap-2">
            {photo.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full px-3 py-1 text-sm bg-white/20 backdrop-blur-md text-white/90 border border-white/30"
                style={{ color: 'rgba(255,255,255,0.9)' }}
              >
                {tag}
              </span>
            ))}
            <span className="text-xs text-white/70 ml-1">
              {photo.views ?? 0} 浏览 · {photo.likes ?? 0} 点赞
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 照片轮播图组件
 * @returns 轮播图 JSX，加载中或无数据时显示占位
 */
export function PhotoCarousel() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { photos, isLoading: isFallbackLoading } = usePhotos();
  // 精品图：优先作为轮播内容；后端在无精品图时已回退为热度最高作品，接口不可用时回退到最新照片
  const [featuredPhotos, setFeaturedPhotos] = useState<PhotoListItem[]>([]);
  const [isFeaturedLoading, setIsFeaturedLoading] = useState(true);
  // currentIndex：当前激活的幻灯片索引
  const [currentIndex, setCurrentIndex] = useState(0);
  // isAutoPlaying：是否处于自动播放状态，用户手动操作后暂停
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);
  const isLoading = isFeaturedLoading || (featuredPhotos.length === 0 && isFallbackLoading);
  // 优先展示精品图（无精品图时后端回退热度最高），最多 6 张
  const carouselPhotos = (featuredPhotos.length > 0 ? featuredPhotos : photos).slice(0, 6);

  /** 拉取精品图（含热度回退），失败时静默回退到最新照片轮播 */
  useEffect(() => {
    getFeaturedPhotos(6)
      .then((res) => {
        setFeaturedPhotos(res.success && res.data ? res.data : []);
      })
      .catch(() => setFeaturedPhotos([]))
      .finally(() => setIsFeaturedLoading(false));
  }, []);

  // 照片数量减少时（如刷新数据）钳制当前索引到有效范围
  useEffect(() => {
    if (currentIndex >= carouselPhotos.length && carouselPhotos.length > 0) {
      setCurrentIndex(carouselPhotos.length - 1);
    }
  }, [carouselPhotos.length, currentIndex]);

  // 自动播放定时器：默认每 4 秒切换下一张；卸载或暂停时清理；移动端为横滑卡片不自动播放。
  // V4.17.8：接入用户偏好（此前「轮播图自动播放」「切换间隔」两个设置项写入 localStorage
  // 却没有任何读取方，属假开关 —— 用户关掉自动播放后轮播照转）。
  useEffect(() => {
    if (isMobile || !isAutoPlaying || carouselPhotos.length === 0) return;
    // 每次挂载读取一次偏好即可（偏好变更需刷新页面，与设置页提示一致）
    const prefs = getPreferences();
    if (!prefs.carouselAutoplay) return;

    const timer = setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % carouselPhotos.length);
    }, Math.max(1000, prefs.carouselInterval));

    return () => clearInterval(timer);
  }, [isMobile, isAutoPlaying, carouselPhotos.length]);

  /** 切换到上一张并暂停自动播放 */
  const goToPrev = useCallback(() => {
    setCurrentIndex((prev) => (prev - 1 + carouselPhotos.length) % carouselPhotos.length);
    setIsAutoPlaying(false);
  }, [carouselPhotos.length]);

  /** 切换到下一张并暂停自动播放 */
  const goToNext = useCallback(() => {
    setCurrentIndex((prev) => (prev + 1) % carouselPhotos.length);
    setIsAutoPlaying(false);
  }, [carouselPhotos.length]);

  /** 跳转到指定索引并暂停自动播放 */
  const goToSlide = useCallback((index: number) => {
    setCurrentIndex(index);
    setIsAutoPlaying(false);
  }, []);

  /** 点击幻灯片跳转到对应照片详情页 */
  const handleSlideClick = useCallback((photo: PhotoListItem) => {
    navigate(`/photos/${photo.id}`);
  }, [navigate]);

  if (isLoading || carouselPhotos.length === 0) {
    return (
      <div className="relative w-full px-4 py-8">
        <div className="relative mx-auto max-w-[1200px] h-[400px] md:h-[500px] flex items-center justify-center">
          <div className={`w-8 h-8 border-4 border-t-transparent rounded-full animate-spin border-gray-300 border-t-blue-600`} />
        </div>
      </div>
    );
  }

  // 移动端：横滑 Snap 滚动卡片（不自动播放、无箭头/指示点），桌面端渲染下方轮播
  if (isMobile) {
    return (
      <div className="w-full py-2">
        {/* -mx-4 抵消外层页面水平 padding，实现首尾卡片出血对齐与相邻卡片 peek 效果 */}
        <div className="-mx-4 flex gap-3 overflow-x-auto px-4 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {carouselPhotos.map((photo) => (
            <div
              key={photo.id}
              onClick={() => handleSlideClick(photo)}
              className="w-[85%] shrink-0 snap-center cursor-pointer"
            >
              <div className="relative aspect-[4/3] overflow-hidden rounded-xl shadow-lg">
                <CachedImage
                  src={photo.thumbnail_path}
                  alt={photo.title}
                  className="h-full w-full object-cover"
                />
                <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-4">
                  <h2 className="mb-1 truncate text-base font-bold text-white">{photo.title}</h2>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {photo.tags.slice(0, 2).map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-white/30 bg-white/20 px-2 py-0.5 text-xs text-white/90 backdrop-blur-md"
                      >
                        {tag}
                      </span>
                    ))}
                    <span className="ml-1 text-[11px] text-white/70">
                      {photo.views ?? 0} 浏览 · {photo.likes ?? 0} 点赞
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full px-4 py-8">
      <div className="relative mx-auto max-w-[1200px] h-[400px] md:h-[500px]">
        {carouselPhotos.map((photo, index) => (
          <CarouselSlide
            key={photo.id}
            photo={photo}
            isActive={index === currentIndex}
            onClick={() => handleSlideClick(photo)}
          />
        ))}

        <button
          onClick={(e) => {
            e.stopPropagation();
            goToPrev();
          }}
          className={`absolute left-4 top-1/2 -translate-y-1/2 z-10 rounded-full p-3 transition-all hover:scale-110 bg-white/80 hover:bg-white text-gray-800 shadow-lg`}
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            goToNext();
          }}
          className={`absolute right-4 top-1/2 -translate-y-1/2 z-10 rounded-full p-3 transition-all hover:scale-110 bg-white/80 hover:bg-white text-gray-800 shadow-lg`}
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      <div className="flex justify-center gap-3 mt-6">
        {carouselPhotos.map((_, index) => (
          <button
            key={index}
            onClick={(e) => {
              e.stopPropagation();
              goToSlide(index);
            }}
            className={`transition-all duration-300 rounded-full ${
              index === currentIndex
                ? `w-8 h-3 bg-gray-800/70`
                : `w-3 h-3 bg-gray-400/30 hover:bg-gray-400/50`
            }`}
          />
        ))}
      </div>

      <div className="flex justify-center mt-4">
        <button
          onClick={() => setIsAutoPlaying(!isAutoPlaying)}
          className={`text-sm flex items-center gap-2 transition-colors text-gray-500 hover:text-gray-700`}
        >
          {isAutoPlaying ? (
            <>
              <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
              </svg>
              自动播放中
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" />
              </svg>
              点击恢复自动播放
            </>
          )}
        </button>
      </div>
    </div>
  );
}

export default PhotoCarousel;