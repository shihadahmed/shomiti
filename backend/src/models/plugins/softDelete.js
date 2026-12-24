import mongoose from 'mongoose';

const ACTIVE_SCOPE = Object.freeze({ deletedAt: null });
const ROOT_SCOPE = Object.freeze({
  $or: [{ deletedAt: null }, { deletedAsRoot: true }],
});

const QUERY_HOOKS = [
  'find',
  'findOne',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndRemove',
  'countDocuments',
  'distinct',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
];

function scopeFor(options) {
  if (!options) return ACTIVE_SCOPE;
  if (options.includeDeleted === true) return null;
  if (options.includeDeletedRoots === true) return ROOT_SCOPE;
  return ACTIVE_SCOPE;
}

/**
 * Adds the four soft-delete fields and applies the default active scope to
 * every normal query, update, delete, and aggregate. Callers must explicitly
 * opt out with `withDeleted()` or a server-built `includeDeletedRoots` option.
 */
export default function softDeletePlugin(schema) {
  schema.add({
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    deletionBatch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DeletionBatch',
      default: null,
      index: true,
    },
    deletedAsRoot: { type: Boolean, default: false, index: true },
  });

  for (const hookName of QUERY_HOOKS) {
    schema.pre(hookName, function applySoftDeleteScope() {
      const options = this.getOptions ? this.getOptions() : this.options;
      const scope = scopeFor(options);
      if (!scope) return;
      // Pushing into $and keeps existing top-level $or/$and filters intact.
      this.and([scope]);
    });
  }

  schema.pre('aggregate', function applySoftDeleteAggregateScope() {
    const scope = scopeFor(this.options);
    if (!scope) return;
    this.pipeline().unshift({ $match: scope });
  });
}
