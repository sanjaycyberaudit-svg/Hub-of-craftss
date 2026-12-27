"use client";

import { gql } from "@/gql";
import Image from "next/image";
import React from "react";
import { Card } from "../../../components/ui/card";

import { CDN_PRESETS, cdnImageUrl } from "@/lib/media/cdn-image";
import { cn, getStorefrontImageProps } from "@/lib/utils";
import { useQuery } from "@urql/next";
import { Icons } from "../../../components/layouts/icons";
import { Skeleton } from "../../../components/ui/skeleton";

interface ImagePreviewCard extends React.ComponentProps<typeof Card> {
  mediaId: string;
}

export const FetchMediaQuery = gql(/* GraphQL */ `
  query FetchMediaQuery($mediaId: String) {
    mediasCollection(filter: { id: { eq: $mediaId } }) {
      edges {
        node {
          id
          alt
          key
        }
      }
    }
  }
`);

function ImagePreviewCard({ mediaId }: ImagePreviewCard) {
  const [{ data, fetching, error }] = useQuery({
    query: FetchMediaQuery,
    variables: {
      mediaId: mediaId,
    },
  });

  if (fetching)
    return (
      <div>
        <Skeleton />
      </div>
    );

  if (error) return <div>Error! Media fetch error</div>;

  const media = data?.mediasCollection?.edges?.[0]?.node;
  if (!media) {
    return (
      <div className="flex h-[120px] w-[120px] items-center justify-center rounded border text-xs text-muted-foreground">
        Image missing
      </div>
    );
  }

  const thumbSrc = cdnImageUrl(media.key, CDN_PRESETS.thumb);

  return (
    <Card className="group relative">
      <div className="relative">
        <Image
          className="group-hover:opacity-80 transition-all duration-200"
          src={thumbSrc}
          alt={media.alt}
          width={120}
          height={120}
          {...getStorefrontImageProps(thumbSrc)}
        />
        <Icons.edit
          className={cn(
            "absolute w-5 h-5 right-2 top-2 hidden group-hover:block",
          )}
        />
      </div>
    </Card>
  );
}

export default ImagePreviewCard;
