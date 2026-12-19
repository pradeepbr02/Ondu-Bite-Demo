'use client';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, apiEnvelope, ApiError } from '@/lib/api';
import { collectCatalog } from '@/lib/catalog-pages';
import type { CatalogSnapshot } from '@/lib/catalog';
import type { Address, Cart, CartInput, Category, Customer, Product } from '@/lib/types';

const emptyCart: Cart = {
  revision: 0,
  currency: 'INR',
  items: [],
  subtotalPaise: 0,
  canCheckout: false,
};
const emptyCatalog: CatalogSnapshot = { products: [], categories: [], error: null };
const guestKey = 'ondu-packet-guest-cart-v1';
const legacyGuestKey = 'nalla-guest-cart-v1';
const catalogRetryDelays = [3000, 10000, 20000];
type Context = {
  products: Product[];
  categories: Category[];
  catalogError: string | null;
  catalogPending: boolean;
  applyCatalogBootstrap: (catalog: CatalogSnapshot) => void;
  reloadCatalog: () => Promise<void>;
  customer: Customer | null;
  guestCheckout: boolean;
  ready: boolean;
  cartReady: boolean;
  cart: Cart;
  busy: boolean;
  notice: string;
  notify: (message: string) => void;
  login: (email: string, password: string) => Promise<void>;
  loginWithPhone: (phone: string, code: string) => Promise<void>;
  beginGuestCheckout: (email: string, address: Omit<Address, 'id'>) => Promise<void>;
  logout: (allDevices?: boolean) => Promise<void>;
  addItem: (sku: string, quantity?: number) => Promise<boolean>;
  setQuantity: (sku: string, quantity: number) => Promise<boolean>;
  refreshCart: () => Promise<void>;
};
const StoreContext = createContext<Context | null>(null);

function readGuest(): CartInput[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(guestKey) ?? localStorage.getItem(legacyGuestKey) ?? '[]',
    );
    if (!Array.isArray(value)) return [];
    return value
      .slice(0, 20)
      .filter(
        (i) =>
          i &&
          typeof i.sku === 'string' &&
          /^[A-Z0-9-]{1,80}$/.test(i.sku) &&
          Number.isInteger(i.quantity) &&
          i.quantity > 0 &&
          i.quantity <= 20,
      );
  } catch {
    return [];
  }
}
function saveGuest(items: CartInput[]) {
  try {
    localStorage.setItem(guestKey, JSON.stringify(items));
    localStorage.removeItem(legacyGuestKey);
  } catch {
    /* Cart still works in memory. */
  }
}
function guestCart(items: CartInput[], products: Product[]): Cart {
  const described = items.map((item) => {
    const product = products.find((p) => p.variants.some((v) => v.sku === item.sku));
    const variant = product?.variants.find((v) => v.sku === item.sku);
    return {
      ...item,
      name: product?.name,
      productSlug: product?.slug,
      weightGrams: variant?.weightGrams,
      unitPricePaise: variant?.pricePaise ?? null,
      lineTotalPaise: variant ? variant.pricePaise * item.quantity : null,
      available: !!variant?.inStock,
      issue: !variant ? 'PRODUCT_UNAVAILABLE' : !variant.inStock ? 'INSUFFICIENT_STOCK' : null,
    };
  });
  return {
    revision: 0,
    currency: 'INR',
    items: described,
    subtotalPaise: described.some((i) => i.lineTotalPaise === null)
      ? null
      : described.reduce((sum, i) => sum + i.lineTotalPaise!, 0),
    canCheckout: described.length > 0 && described.every((i) => i.available),
  };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const { products, categories, error: catalogError } = catalog ?? emptyCatalog;
  const catalogPending = catalog === null;
  const [catalogRetry, setCatalogRetry] = useState(0);
  const catalogRequest = useRef(0);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [ready, setReady] = useState(false);
  const cartReady = ready && (customer !== null || !catalogPending);
  const [storedCart, setCart] = useState<Cart>(emptyCart);
  const cart = useMemo(
    () => (customer ? storedCart : guestCart(storedCart.items, products)),
    [customer, products, storedCart],
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const locked = useRef(false);
  const notify = useCallback((message: string) => setNotice(message), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const applyCatalogBootstrap = useCallback((snapshot: CatalogSnapshot) => {
    setCatalog((current) => current ?? snapshot);
  }, []);

  const reloadCatalog = useCallback(async () => {
    const request = ++catalogRequest.current;
    try {
      const [first, categories] = await Promise.all([
        apiEnvelope<Product[]>('products?limit=40'),
        api<Category[]>('categories'),
      ]);
      const products = await collectCatalog(first, (page) =>
        apiEnvelope<Product[]>(`products?limit=40&page=${page}`),
      );
      if (request === catalogRequest.current) {
        setCatalog({ products, categories, error: null });
      }
    } catch (failure) {
      if (request === catalogRequest.current) {
        const error = failure instanceof Error ? failure.message : 'Could not load products.';
        setCatalog((current) => (current ? { ...current, error } : current));
      }
    }
  }, []);

  const catalogUnavailable = Boolean(catalogError);
  useEffect(() => {
    const delay = catalogRetryDelays[catalogRetry];
    if (!catalogUnavailable || delay === undefined) return;
    const timer = setTimeout(() => {
      void reloadCatalog().then(() => setCatalogRetry((attempt) => attempt + 1));
    }, delay);
    return () => clearTimeout(timer);
  }, [catalogUnavailable, catalogRetry, reloadCatalog]);

  async function loadCustomerCart(profile: Customer) {
    setCustomer(profile);
    let saved = await api<Cart>('cart');
    const guest = profile.guest ? [] : readGuest();
    if (guest.length) {
      const merged = new Map(saved.items.map((i) => [i.sku, i.quantity]));
      for (const i of guest) merged.set(i.sku, Math.min(20, (merged.get(i.sku) ?? 0) + i.quantity));
      try {
        saved = await api<Cart>('cart', {
          method: 'PUT',
          body: JSON.stringify({
            revision: saved.revision,
            items: [...merged].slice(0, 20).map(([sku, quantity]) => ({ sku, quantity })),
          }),
        });
        saveGuest([]);
      } catch {
        notify('Signed in. Your saved cart is loaded; some guest items could not be merged.');
      }
    }
    setCart(saved);
  }
  useEffect(() => {
    let alive = true;
    setCart(guestCart(readGuest(), []));
    void api<Customer>('auth/me')
      .then((profile) => {
        if (alive) return loadCustomerCart(profile);
      })
      .catch((error) => {
        if (!(error instanceof ApiError && error.status === 401))
          notify('You can browse now. Sign-in is temporarily unavailable.');
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    const expired = () => {
      setCustomer(null);
      setCart(guestCart(readGuest(), []));
      notify('Your session expired. Please sign in again.');
    };
    window.addEventListener('session-expired', expired);
    return () => {
      alive = false;
      window.removeEventListener('session-expired', expired);
    };
    // Session bootstrap runs once; catalog refresh must not re-merge guest items.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function finishSignIn(path: string, credentials: Record<string, string>) {
    const profile = await api<Customer>(path, {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
    if (customer?.guest) saveGuest(cart.items.map(({ sku, quantity }) => ({ sku, quantity })));
    await loadCustomerCart(profile);
    setReady(true);
    notify(`Welcome back, ${profile.name.split(' ')[0]}.`);
  }
  async function beginGuestCheckout(email: string, address: Omit<Address, 'id'>) {
    const items = cart.items.map(({ sku, quantity }) => ({ sku, quantity }));
    const profile = await api<Customer>('auth/guest', {
      method: 'POST',
      body: JSON.stringify({ email, address, items }),
    });
    // The server has the full cart once it issues the guest session.
    saveGuest([]);
    await loadCustomerCart(profile);
  }
  async function logout(allDevices = false) {
    try {
      await api(allDevices ? 'auth/logout-all' : 'auth/logout', { method: 'POST' });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
    }
    setCustomer(null);
    saveGuest([]);
    setCart(emptyCart);
    notify(allDevices ? 'You’re signed out on all devices.' : 'You’re signed out. See you soon!');
  }
  async function refreshCart() {
    if (customer) setCart(await api<Cart>('cart'));
    else setCart(guestCart(readGuest(), []));
  }
  async function mutate(sku: string, quantity: number, increment: boolean) {
    if (!cartReady || locked.current) return false;
    locked.current = true;
    setBusy(true);
    try {
      const current = cart.items.find((i) => i.sku === sku)?.quantity ?? 0;
      const nextQuantity = increment ? current + quantity : quantity;
      if (nextQuantity > 20) throw new Error('You can add up to 20 packs of each size.');
      const items: CartInput[] = cart.items
        .map((i) => ({ sku: i.sku, quantity: i.sku === sku ? nextQuantity : i.quantity }))
        .filter((i) => i.quantity > 0);
      if (!current && nextQuantity > 0) items.push({ sku, quantity: nextQuantity });
      if (items.length > 20) throw new Error('Your cart can hold up to 20 different packs.');
      if (customer)
        setCart(
          await api<Cart>('cart', {
            method: 'PUT',
            body: JSON.stringify({ revision: cart.revision, items }),
          }),
        );
      else {
        saveGuest(items);
        setCart(guestCart(items, []));
      }
      if (increment) notify('A little goodness added to your bag.');
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'CART_CONFLICT') {
        await refreshCart().catch(() => {});
        notify('Your bag changed in another tab. We’ve refreshed it; please try again.');
      } else notify(error instanceof Error ? error.message : 'Could not update your bag.');
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <StoreContext.Provider
      value={{
        products,
        categories,
        catalogError,
        catalogPending,
        applyCatalogBootstrap,
        reloadCatalog,
        customer: customer?.guest ? null : customer,
        guestCheckout: customer?.guest === true,
        ready,
        cartReady,
        cart,
        busy,
        notice,
        notify,
        login: (email, password) => finishSignIn('auth/login', { email, password }),
        loginWithPhone: (phone, code) => finishSignIn('auth/phone/verify', { phone, code }),
        beginGuestCheckout,
        logout,
        addItem: (sku, quantity = 1) => mutate(sku, quantity, true),
        setQuantity: (sku, quantity) => mutate(sku, quantity, false),
        refreshCart,
      }}
    >
      {children}
      <div className={`toast ${notice ? 'visible' : ''}`} role="status" aria-live="polite">
        {notice}
      </div>
    </StoreContext.Provider>
  );
}

export function CatalogBootstrapResult({ catalog }: { catalog: CatalogSnapshot }) {
  const { applyCatalogBootstrap } = useStore();
  useEffect(() => applyCatalogBootstrap(catalog), [applyCatalogBootstrap, catalog]);
  return null;
}

export function useStore() {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreProvider is required.');
  return store;
}
