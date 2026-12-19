'use client';
import { useState } from 'react';
import { Flower2 } from 'lucide-react';
import { categorySlugs, type Product } from '@/lib/types';
import catalogThumbnails from '@/lib/catalog-thumbnails.json';
import { useStore } from './store-provider';
import { useNearViewport } from './use-near-viewport';

const productMedia = /^\/media\/product-[a-f0-9]{24}$/;
const bundledThumbnails = new Set(catalogThumbnails);
const thumbnailWidths = [320, 400, 560, 800];
const thumbnailSizes =
  '(max-width: 760px) calc(50vw - 24px), (max-width: 1000px) calc(33vw - 32px), 305px';

function FoodImage({ source, alt, priority, eager }: {
  source: string;
  alt: string;
  priority: boolean;
  eager: boolean;
}) {
  const [attempt, setAttempt] = useState<'initial' | 'original' | 'failed'>('initial');
  if (attempt === 'failed') return <Flower2 className="food-placeholder" aria-hidden="true" />;

  const responsive = attempt === 'initial' && !priority && productMedia.test(source);
  const asset = source.slice('/media/'.length);
  const bundled = responsive && bundledThumbnails.has(asset);
  const srcSet = responsive
    ? thumbnailWidths.map((width) => {
        const path = bundled ? `/images/catalog-v1/${asset}-${width}w.webp` : `${source}-${width}w`;
        return `${path} ${width}w`;
      }).join(', ')
    : undefined;
  return (
    <img
      key={attempt}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      fetchPriority={eager ? 'high' : 'auto'}
      sizes={responsive ? thumbnailSizes : undefined}
      srcSet={srcSet}
      src={source}
      onError={() => setAttempt(responsive ? 'original' : 'failed')}
    />
  );
}

export function FoodVisual({
  category,
  image,
  className = '',
  alt = '',
  priority = false,
  loading,
  presentation,
}: {
  category: string;
  image?: string;
  className?: string;
  alt?: string;
  priority?: boolean;
  loading?: 'eager' | 'lazy';
  presentation?: Product['imagePresentation'];
}) {
  const { ref, visible } = useNearViewport<HTMLDivElement>(priority || loading !== undefined);
  const { categories, products } = useStore();
  const index = Math.max(0, categorySlugs.indexOf(category));
  const source =
    image ||
    categories.find((c) => c.slug === category)?.image ||
    products.find((p) => p.category === category && p.images.length)?.images[0];
  const product = products.find((p) => p.images[0] === source);
  const layout =
    presentation ??
    product?.imagePresentation ??
    categories.find((c) => c.image === source)?.imagePresentation;
  const layoutClass =
    layout === 'package' ? 'package-photo' : layout === 'package-scene' ? 'package-scene' : '';
  return (
    <div
      ref={ref}
      data-category={category}
      className={`food-visual food-${index} ${layoutClass} ${className}`}
      aria-busy={!!source && !visible}
    >
      {source && visible ? (
        <FoodImage
          key={source}
          source={source}
          alt={alt}
          priority={priority}
          eager={priority || loading === 'eager'}
        />
      ) : (
        <Flower2 className="food-placeholder" aria-hidden="true" />
      )}
    </div>
  );
}
