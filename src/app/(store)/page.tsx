import Link from "next/link";
import { Shell } from "@/components/layouts/Shell";
import { DeferredStoreButterflies } from "@/components/layouts/DeferredStoreButterflies";
import { Icons } from "@/components/layouts/icons";
import {
  HomeHeroCarousel,
  HomeCategoriesCarousel,
  HomePriceCarousel,
  HomeTestimonialsCarousel,
  HomeShoppableReels,
  HomeExploreLinks,
} from "@/features/storefront/components";
import { heroSlides } from "@/config/heroSlides";
import { getHomeBannerSlidesCached } from "@/lib/integrations/settings";
import { withTimeoutFallback } from "@/lib/resilience";
import { getLandingPageDataCached } from "@/lib/storefront/landing-data";
import { getShopByPriceBucketsCached } from "@/lib/storefront/shop-by-price";
import { getProductPackLabelsByIds } from "@/lib/products/pack.server";
import { siteConfig } from "@/config/site";
import { cn } from "@/lib/utils";
import type { Metadata } from "next";

export const revalidate = 300; // keep in sync with STOREFRONT_REVALIDATE_SECONDS

export const metadata: Metadata = {
  title: {
    absolute: "Hub of craftss | Make · Craft · Create",
  },
  description:
    "Shop terracotta raw materials and art & craft supplies at Hub of craftss by Shaaru in Madurai. Make · Craft · Create.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Hub of craftss | Make · Craft · Create",
    description:
      "Shop terracotta raw materials and art & craft supplies at Hub of craftss by Shaaru in Madurai.",
    url: "/",
    images: [
      {
        url: "/images/hoc-og-share.jpg",
        width: 1200,
        height: 630,
        alt: "Hub of craftss — Make · Craft · Create",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Hub of craftss | Make · Craft · Create",
    description:
      "Shop terracotta raw materials and art & craft supplies at Hub of craftss by Shaaru in Madurai.",
    images: ["/images/hoc-og-share.jpg"],
  },
};

/** Keep under Workers Free CPU; landing is GraphQL-only and must win first. */
const SECTION_TIMEOUT_MS = 8000;

export default async function Home() {
  // Landing first (GraphQL-only). Do not Promise.all with Drizzle — a hung
  // Postgres connect on Workers blocks the isolate so section timeouts never fire.
  const data = await withTimeoutFallback(
    "home:landing",
    getLandingPageDataCached(),
    SECTION_TIMEOUT_MS,
    null,
  );

  const [homeBannerSlides, priceBuckets] = await Promise.all([
    withTimeoutFallback(
      "home:banner",
      getHomeBannerSlidesCached(),
      SECTION_TIMEOUT_MS,
      null,
    ),
    withTimeoutFallback<
      Awaited<ReturnType<typeof getShopByPriceBucketsCached>>
    >(
      "home:priceBuckets",
      getShopByPriceBucketsCached(),
      Math.min(SECTION_TIMEOUT_MS, 4000),
      [],
    ),
  ]);

  // Contact comes from store layout providers; use site default for this section only.
  const phone = siteConfig.phone;

  // Drafts are excluded in LandingRouteQuery (is_draft: false) — no Drizzle.
  const products = data?.products;
  const featuredProducts = products?.edges ?? [];
  const collectionScrollCards = data?.collectionScrollCards;
  const homeTestimonials = data?.homeTestimonials;
  const slides = homeBannerSlides?.length ? homeBannerSlides : heroSlides;

  const featuredPackLabels = await getProductPackLabelsByIds(
    featuredProducts.map(({ node }) => node.id),
  );

  return (
    <main className="min-h-screen w-full min-w-0 overflow-x-hidden">
      <DeferredStoreButterflies />
      <HomeHeroCarousel slides={slides} />

      <Shell>
        {!data ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-6 my-6 text-sm">
            <p className="font-semibold mb-2">Store data not loaded</p>
            <p className="text-muted-foreground mb-2">
              Catalog is temporarily unavailable. GraphQL is enabled — this is
              usually a Worker timeout or cache miss. Refresh in a moment, or
              open{" "}
              <Link className="underline" href="/shop">
                /shop
              </Link>
              .
            </p>
          </div>
        ) : null}

        {collectionScrollCards?.edges?.length ? (
          <HomeCategoriesCarousel
            initialEdges={collectionScrollCards.edges}
            initialPageInfo={{
              hasNextPage: Boolean(collectionScrollCards.pageInfo?.hasNextPage),
              endCursor: collectionScrollCards.pageInfo?.endCursor ?? null,
            }}
          />
        ) : null}

        {priceBuckets.length ? (
          <HomePriceCarousel buckets={priceBuckets} />
        ) : null}

        {featuredProducts.length ? (
          <HomeShoppableReels
            products={featuredProducts}
            packLabels={featuredPackLabels}
          />
        ) : null}

        {homeTestimonials?.edges?.length ? (
          <HomeTestimonialsCarousel testimonials={homeTestimonials.edges} />
        ) : null}

        <HomeExploreLinks />
        <TrustFeatures phone={phone} />
      </Shell>
    </main>
  );
}

function TrustFeatures({ phone }: { phone: string }) {
  const features = [
    {
      Icon: Icons.package,
      title: "Affordable Shipping",
      description: "Low delivery charges for orders across India.",
      iconClass: "text-brand-rose",
    },
    {
      Icon: Icons.cart,
      title: "Contact Support",
      description: `Call ${phone} or email us anytime.`,
      iconClass: "text-brand-gold",
    },
    {
      Icon: Icons.tag,
      title: "Easy Replacement",
      description: "Simple returns on eligible items.",
      iconClass: "text-brand-rose",
    },
    {
      Icon: Icons.award,
      title: "Secure Checkout",
      description: "Safe, trusted payment flow.",
      iconClass: "text-brand-gold",
    },
  ];

  return (
    <section className="craft-stitch grid grid-cols-2 gap-6 rounded-2xl border-brand-gold/30 bg-card/80 px-3 py-10 md:grid-cols-4 md:gap-10 md:px-6 md:py-16">
      {features.map(({ Icon, title, description, iconClass }, index) => (
        <div className="text-center px-2" key={`trust_${index}`}>
          <div className="mb-3 flex justify-center">
            <span
              className={cn(
                "inline-flex h-12 w-12 items-center justify-center rounded-full bg-card shadow-[0_8px_24px_-12px_rgba(192,48,120,0.35)] ring-1 ring-brand-rose/15",
              )}
            >
              <Icon className={cn("h-6 w-6", iconClass)} />
            </span>
          </div>
          <h4 className="text-sm md:text-base font-semibold mb-1">{title}</h4>
          <p className="text-xs md:text-sm text-muted-foreground leading-relaxed">
            {description}
          </p>
        </div>
      ))}
    </section>
  );
}
