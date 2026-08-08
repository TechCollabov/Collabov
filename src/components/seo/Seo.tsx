import React from 'react';
import { Helmet } from 'react-helmet-async';

export const SITE_NAME = 'Collabov';
export const SITE_URL = 'https://collabov.com';
// TODO: swap for a proper 1200x630 PNG once one exists — svg is a safe fallback
// (resolves, unlike a nonexistent /og-default.png) but not ideal for social cards.
export const DEFAULT_OG_IMAGE = `${SITE_URL}/favicon.svg`;

interface SeoProps {
  title: string;
  description: string;
  path: string;
  /** Absolute image URL for social/AI preview cards. Falls back to the site default. */
  image?: string;
  /** Set to false on pages that shouldn't be indexed (auth flows, private dashboards). */
  index?: boolean;
  type?: 'website' | 'article' | 'profile';
  /** Extra <script type="application/ld+json"> blobs (already JSON.stringify-able objects). */
  jsonLd?: object | object[];
}

/**
 * Per-page SEO tags. Rendered via react-helmet-async so title/description/canonical/
 * Open Graph/JSON-LD update on client-side route changes for JS-executing crawlers
 * (Googlebot, Bingbot). Non-JS crawlers (most AI answer-engine bots) only ever see
 * index.html's static defaults plus robots.txt/sitemap.xml/llms.txt.
 */
const Seo: React.FC<SeoProps> = ({ title, description, path, image, index = true, type = 'website', jsonLd }) => {
  const url = `${SITE_URL}${path}`;
  const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
  const ogImage = image ?? DEFAULT_OG_IMAGE;
  const ldBlocks = jsonLd ? (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) : [];

  return (
    <Helmet>
      <title>{fullTitle}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={url} />
      <meta name="robots" content={index ? 'index, follow' : 'noindex, nofollow'} />

      <meta property="og:type" content={type} />
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={url} />
      <meta property="og:image" content={ogImage} />

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={ogImage} />

      {ldBlocks.map((block, i) => (
        <script key={i} type="application/ld+json">
          {JSON.stringify(block)}
        </script>
      ))}
    </Helmet>
  );
};

export default Seo;
