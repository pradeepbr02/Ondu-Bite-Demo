import type { Metadata } from 'next';
import { Suspense } from 'react';
import { loadCatalog } from '@/lib/catalog';
import { landingIcon } from '@/lib/media';
import { CatalogBootstrapResult, StoreProvider } from '@/components/store-provider';
import { Shell } from '@/components/shell';
import './globals.css';
import './brand.css';
import './pantry.css';
import './catalog.css';
import './identity.css';
import './assistant.css';
import './reviews.css';
import './bag-preview.css';
import './search.css';
export const metadata: Metadata = {
  title: { default: 'Ondu Packet — A little goodness, every day', template: '%s | Ondu Packet' },
  description:
    'Ready-to-eat favourites and Bisibele Bath, Rava Idli and Gulab Jamun mixes, filter coffee and Karnataka snacks. A little taste of home from Ondu Packet.',
  icons: { icon: { url: landingIcon, type: 'image/webp' } },
};

async function CatalogBootstrap() {
  const catalog = await loadCatalog();
  return <CatalogBootstrapResult catalog={catalog} />;
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <StoreProvider>
          <Shell whatsappNumber={process.env.WHATSAPP_ORDER_NUMBER}>{children}</Shell>
          <Suspense fallback={null}>
            <CatalogBootstrap />
          </Suspense>
        </StoreProvider>
      </body>
    </html>
  );
}
