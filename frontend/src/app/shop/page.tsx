import { Suspense } from 'react';
import { Shop } from '@/components/catalog';
import { Loading } from '@/components/customer';
import { loadCatalog } from '@/lib/catalog';

export const metadata = { title: 'Shop the pantry' };

async function ShopContent() {
  return <Shop initialCatalog={await loadCatalog()} />;
}

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <ShopContent />
    </Suspense>
  );
}
