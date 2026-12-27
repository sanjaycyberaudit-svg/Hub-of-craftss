import { CollectionCardFragment } from "@/features/collections";
import { HomeFeaturedProductFragment } from "@/features/storefront/components";
import { TestimonialCardFragment } from "@/features/testimonials";
import type { LandingRouteQueryQuery } from "@/gql/graphql";
import { gql } from "@/gql";
import { CACHE_TAGS } from "@/lib/cache/constants";
import { withStorefrontCache } from "@/lib/cache/storefront-cache";
import { withFallback } from "@/lib/resilience";
import { getClient } from "@/lib/urql";

const LandingRouteQuery = gql(/* GraphQL */ `
  query LandingRouteQuery {
    products: productsCollection(
      filter: { featured: { eq: true } }
      first: 12
      orderBy: [{ created_at: DescNullsLast }]
    ) {
      edges {
        node {
          id
          ...HomeFeaturedProductFragment
        }
      }
    }

    collectionScrollCards: collectionsCollection(
      first: 8
      orderBy: [{ order: DescNullsLast }, { label: AscNullsLast }]
    ) {
      edges {
        node {
          id
          ...CollectionCardFragment
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }

    homeTestimonials: testimonialsCollection(
      filter: { is_published: { eq: true } }
      first: 12
      orderBy: [{ order: DescNullsLast }, { created_at: DescNullsLast }]
    ) {
      edges {
        node {
          id
          ...TestimonialCardFragment
        }
      }
    }
  }
`);

export async function getLandingPageDataCached(): Promise<LandingRouteQueryQuery | null> {
  // GraphQL-only (no Drizzle). Filtering drafts in the query avoids Workers
  // Postgres hangs when Hyperdrive is unset — that used to null out the home page.
  // Throwing lets the cache keep / retry the last good landing payload.
  return withFallback<LandingRouteQueryQuery | null>(
    "landing",
    () =>
      withStorefrontCache(
        "sf:landing:v3",
        async () => {
          const { data, error } = await getClient().query(
            LandingRouteQuery,
            {},
          );
          if (error) throw error;
          if (!data?.products) {
            throw new Error("Landing GraphQL returned no products connection");
          }
          return data;
        },
        {
          revalidate: 300,
          tags: [
            CACHE_TAGS.products,
            CACHE_TAGS.collections,
            CACHE_TAGS.drafts,
          ],
        },
      ),
    null,
    { attempts: 2 },
  );
}
