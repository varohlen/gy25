import type { APIRoute, GetStaticPaths } from 'astro';
import { getCollection } from 'astro:content';
import { comparisonItems, type ComparisonItem } from '../../../utils/comparison-data';

export const getStaticPaths = (async () => {
  const versions = {
    gy11: await getCollection('gy11-subjects'),
    gy25: await getCollection('gy25-subjects'),
  };
  return Object.entries(versions).flatMap(([version, subjects]) =>
    [...comparisonItems(subjects.map((subject) => subject.data))].map(([code, item]) => ({
      params: { version, code },
      props: { item },
    })),
  );
}) satisfies GetStaticPaths;

export const GET: APIRoute<{ item: ComparisonItem }> = ({ props }) => Response.json(props.item);
