import AuditLog from '../models/AuditLog.js';
import { sanitizeSnapshot } from '../utils/audit.js';

/**
 * Derives a clean action name from the HTTP method and route pattern.
 * Examples:
 *   POST /api/members → member.created
 *   PATCH /api/members/:id → member.updated
 *   DELETE /api/members/:id → member.deactivated
 *   POST /api/savings/manual-entry → savings.recorded
 *   POST /api/approvals/:id/decide → approval.decided
 *   POST /api/expenses → expense.created
 *   POST /api/documents → document.uploaded
 *   DELETE /api/documents/:id → document.deleted
 *   POST /api/roles → role.created
 *   PATCH /api/roles/:id → role.updated
 *   DELETE /api/roles/:id → role.deleted
 */
function deriveAction(method, routePath) {
  // Normalize route path (remove /api prefix and params)
  const path = routePath
    .replace(/^\/api\//, '')
    .replace(/\/:[^/]+/g, '')
    .replace(/\/$/, '');

  const segments = path.split('/');
  const resource = segments[0]?.toLowerCase() || 'unknown';
  const subResource = segments[1]?.toLowerCase();

  // Map HTTP methods to action verbs
  const methodAction = {
    POST: 'created',
    PUT: 'updated',
    PATCH: 'updated',
    DELETE: 'deleted',
  }[method] || 'modified';

  // Special handling for known sub-resources and actions
  if (subResource) {
    // Handle nested routes like /approvals/:id/decide, /savings/manual-entry, etc.
    const actionMap = {
      'decide': 'decided',
      'cancel': 'cancelled',
      'verify': 'verified',
      'approve': 'approved',
      'reject': 'rejected',
      'pay': 'paid',
      'manual-entry': 'recorded',
      'generate-dues': 'generated',
      'upload': 'uploaded',
      'assign': 'assigned',
      'reset-password': 'password_reset',
      'photo': 'photo_updated',
      'role': 'role_updated',
      'account-status': 'status_updated',
    };

    if (actionMap[subResource]) {
      return `${resource}.${actionMap[subResource]}`;
    }

    // Handle nested resource (e.g., /members/:id/photo)
    return `${resource}.${subResource}.${methodAction}`;
  }

  // Special resource-specific actions
  const resourceActions = {
    members: { POST: 'created', PATCH: 'updated', DELETE: 'deactivated' },
    savings: { POST: 'recorded' },
    'savings-settings': { PATCH: 'updated' },
    approvals: { POST: 'created' },
    expenses: { POST: 'created', PATCH: 'updated', DELETE: 'deleted' },
    documents: { POST: 'uploaded', DELETE: 'deleted' },
    roles: { POST: 'created', PATCH: 'updated', DELETE: 'deleted' },
    schemes: { POST: 'created', PATCH: 'updated', DELETE: 'deleted' },
    notifications: { POST: 'created', PATCH: 'read' },
    upload: { POST: 'uploaded' },
    cron: { POST: 'triggered' },
  };

  if (resourceActions[resource]?.[method]) {
    return `${resource}.${resourceActions[resource][method]}`;
  }

  return `${resource}.${methodAction}`;
}

/**
 * Derives a human-readable summary from the action and response data.
 */
function deriveSummary(action, responseData, method, routePath) {
  const actionSummaries = {
    'member.created': 'Created new member',
    'member.updated': 'Updated member profile',
    'member.deactivated': 'Deactivated member',
    'member.photo_updated': 'Updated member photo',
    'member.role_updated': 'Updated member role',
    'member.status_updated': 'Updated member portal access',
    'member.password_reset': 'Reset member password',
    'savings.recorded': 'Recorded manual savings entry',
    'savings.generated': 'Generated savings dues',
    'savings.paid': 'Recorded savings payment',
    'savings.verified': 'Verified payment slip',
    'approval.created': 'Created approval request',
    'approval.decided': 'Decided on approval request',
    'approval.cancelled': 'Cancelled approval request',
    'expense.created': 'Created expense request',
    'expense.updated': 'Updated expense request',
    'expense.deleted': 'Deleted expense request',
    'document.uploaded': 'Uploaded document',
    'document.deleted': 'Deleted document',
    'role.created': 'Created new role',
    'role.updated': 'Updated role',
    'role.deleted': 'Deleted role',
    'scheme.created': 'Created new scheme',
    'scheme.updated': 'Updated scheme',
    'scheme.deleted': 'Deleted scheme',
    'notification.created': 'Created notification',
    'notification.read': 'Marked notification as read',
    'upload.uploaded': 'Uploaded file',
    'cron.triggered': 'Triggered cron job',
    'auth.login': 'User logged in',
    'auth.logout': 'User logged out',
    'auth.password_changed': 'Changed password',
    'kyc.submitted': 'Submitted KYC profile',
    'kyc.decided': 'Decided on KYC submission',
  };

  if (actionSummaries[action]) {
    return actionSummaries[action];
  }

  // Fallback: generate from action
  const parts = action.split('.');
  const resource = parts[0];
  const verb = parts[1] || 'modified';
  return `${verb.charAt(0).toUpperCase() + verb.slice(1)} ${resource}`;
}

/**
 * Extracts entityType and entityId from the response data.
 */
function extractEntityInfo(responseData, routePath, method) {
  // Try to get from response data first
  if (responseData?.data) {
    const data = responseData.data;
    // Handle various response shapes
    if (data.member?._id) return { entityType: 'Member', entityId: data.member._id };
    if (data.account?._id) return { entityType: 'SavingsAccount', entityId: data.account._id };
    if (data.approval?._id) return { entityType: 'ApprovalRequest', entityId: data.approval._id };
    if (data.expense?._id) return { entityType: 'Expense', entityId: data.expense._id };
    if (data.document?._id) return { entityType: 'Document', entityId: data.document._id };
    if (data.role?._id) return { entityType: 'Role', entityId: data.role._id };
    if (data.scheme?._id) return { entityType: 'Scheme', entityId: data.scheme._id };
    if (data.payment?._id) return { entityType: 'Payment', entityId: data.payment._id };
    if (data.notification?._id) return { entityType: 'Notification', entityId: data.notification._id };
    if (data._id) return { entityType: 'Unknown', entityId: data._id };
  }

  // Fallback: try to extract from route params
  const idMatch = routePath.match(/\/([a-f\d]{24})(?:\/|$)/i);
  if (idMatch) {
    // Guess entity type from route
    const path = routePath.replace(/^\/api\//, '');
    if (path.startsWith('members')) return { entityType: 'Member', entityId: idMatch[1] };
    if (path.startsWith('savings')) return { entityType: 'Savings', entityId: idMatch[1] };
    if (path.startsWith('approvals')) return { entityType: 'ApprovalRequest', entityId: idMatch[1] };
    if (path.startsWith('expenses')) return { entityType: 'Expense', entityId: idMatch[1] };
    if (path.startsWith('documents')) return { entityType: 'Document', entityId: idMatch[1] };
    if (path.startsWith('roles')) return { entityType: 'Role', entityId: idMatch[1] };
    if (path.startsWith('schemes')) return { entityType: 'Scheme', entityId: idMatch[1] };
    if (path.startsWith('notifications')) return { entityType: 'Notification', entityId: idMatch[1] };
    return { entityType: 'Unknown', entityId: idMatch[1] };
  }

  return { entityType: null, entityId: null };
}

/**
 * Gets client IP address from request.
 */
function getClientIp(req) {
  const forwarded = req.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/**
 * Global audit logging middleware.
 * Automatically logs all successful mutating requests (POST, PUT, PATCH, DELETE)
 * that haven't already been manually logged via writeAudit().
 */
export function auditMiddleware(req, res, next) {
  // Only process mutating methods
  const mutatingMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
  if (!mutatingMethods.includes(req.method)) {
    return next();
  }

  // Skip health checks and cron endpoints without user action
  const quietPaths = ['/api/health', '/api/system', '/api/cron'];
  const requestPath = (req.originalUrl || req.url || '').split('?')[0];
  if (quietPaths.some(p => requestPath === p || requestPath.startsWith(p + '/'))) {
    return next();
  }

  // Skip if already manually logged (req._auditLogged set by writeAudit helper)
  if (req._auditLogged) {
    return next();
  }

  // Capture original res.json to intercept response
  const originalJson = res.json.bind(res);
  let responseData = null;

  res.json = function (body) {
    responseData = body;
    return originalJson(body);
  };

  // Hook into response finish
  res.on('finish', async () => {
    try {
      // Only log successful responses (2xx)
      if (res.statusCode < 200 || res.statusCode >= 300) {
        return;
      }

      // Skip if no authenticated user (shouldn't happen for protected routes, but safety check)
      if (!req.user?._id) {
        return;
      }

      // Derive audit information
      const routePath = req.route?.path || req.originalUrl || req.url || '';
      const action = deriveAction(req.method, routePath);
      const summary = deriveSummary(action, responseData, req.method, routePath);
      const { entityType, entityId } = extractEntityInfo(responseData, routePath, req.method);
      const ip = getClientIp(req);
      const userAgent = req.get('user-agent')?.slice(0, 300);

      // Create audit log entry
      const entry = new AuditLog({
        actor: req.user._id,
        action,
        summary,
        entityType,
        entityId,
        ip,
        userAgent,
        at: new Date(),
      });

      await entry.save();
    } catch (error) {
      // Never let audit logging failures affect the main response
      console.error('[Audit Middleware] Failed to write audit log:', error.message);
    }
  });

  next();
}

export default auditMiddleware;