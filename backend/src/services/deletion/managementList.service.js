import { getPagination, paginationMeta } from '../../utils/pagination.js';
import { rootScopeFor } from '../../utils/softDeleteScope.js';

/**
 * Paginated list that is root-inclusive for Super Admin and active-only for
 * everyone else.
 *
 * Rows are ordered so active rows (`deletedAt == null`) sort before
 * root-deleted rows, then by the caller-supplied `sort`.
 *
 * `populate` entries use `rootScopeFor(actor)` as query options so populated
 * parents show root-deleted labels for Super Admin and stay active-only for
 * everyone else (cascaded children stay null).
 */
export async function listWithDeletedRoots({
  model,
  match = {},
  sort = {},
  query = {},
  actor = null,
  populate = [],
}) {
  const { page, limit, skip } = getPagination(query);
  const options = rootScopeFor(actor);
  const pipeline = [
    { $match: match },
    {
      $addFields: {
        __deletedRank: { $cond: [{ $eq: ['$deletedAt', null] }, 0, 1] },
      },
    },
    { $sort: { __deletedRank: 1, ...sort } },
    {
      $facet: {
        rows: [{ $skip: skip }, { $limit: limit }, { $project: { __deletedRank: 0 } }],
        total: [{ $count: 'count' }],
      },
    },
  ];
  const [facet] = await model.aggregate(pipeline, options);
  const rows = facet?.rows || [];
  const total = facet?.total?.[0]?.count || 0;
  const populated = await model.populate(
    rows,
    populate.map((spec) => ({
      ...(typeof spec === 'string' ? { path: spec } : spec),
      options: {
        ...(typeof spec === 'object' ? spec.options : {}),
        ...options,
      },
    })),
  );
  return {
    items: populated,
    meta: paginationMeta(total, page, limit),
  };
}

/**
 * Non-paginated sorted list that is root-inclusive for Super Admin and
 * active-only for everyone else.
 */
export async function findSortedWithDeletedRoots({
  model,
  match = {},
  sort = {},
  actor = null,
  populate = [],
  limit = null,
}) {
  const options = rootScopeFor(actor);
  const pipeline = [
    { $match: match },
    {
      $addFields: {
        __deletedRank: { $cond: [{ $eq: ['$deletedAt', null] }, 0, 1] },
      },
    },
    { $sort: { __deletedRank: 1, ...sort } },
  ];
  if (limit) pipeline.push({ $limit: limit });
  pipeline.push({ $project: { __deletedRank: 0 } });
  const rows = await model.aggregate(pipeline, options);
  return model.populate(
    rows,
    populate.map((spec) => ({
      ...(typeof spec === 'string' ? { path: spec } : spec),
      options: {
        ...(typeof spec === 'object' ? spec.options : {}),
        ...options,
      },
    })),
  );
}
