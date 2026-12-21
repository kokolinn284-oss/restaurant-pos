/* Reason keys for the audit trail. `audit_logs.reason` keeps the shop's own Burmese prose
   (that is what the search box matches and what the owner reads in the database), and these
   keys ride beside it so the log renders in the viewer's language. Every key here must have a
   template in client/src/auditReasons.js; a key without one falls back to the stored prose. */
export const RQ = {
  DISH_CREATED: 'audit.dish_created',
  DISH_FIELDS_EDITED: 'audit.dish_fields_edited',
  DISH_PRICE_CHANGED: 'audit.dish_price_changed',
  DISH_SALE_ON: 'audit.dish_sale_on',
  DISH_SALE_OFF: 'audit.dish_sale_off',
  DISH_DELETED: 'audit.dish_deleted',
  BULK_DELETED: 'audit.bulk_deleted',
  BULK_SALE_ON: 'audit.bulk_sale_on',
  BULK_SALE_OFF: 'audit.bulk_sale_off',
  PRICE_OVERRIDDEN: 'audit.price_overridden',
  QTY_REDUCED: 'audit.qty_reduced',
  DISCOUNT_APPLIED: 'audit.discount_applied',
  BILL_VOIDED: 'audit.bill_voided',
  BILL_AMENDED: 'audit.bill_amended',
  CREDIT_REPAID: 'audit.credit_repaid',
  STOCK_MOVE: 'audit.stock_move',
  STOCK_COUNT_SAVED: 'audit.stock_count_saved',
  MEMBER_DELETED: 'audit.member_deleted',
  STAFF_CREATED: 'audit.staff_created',
  STAFF_CHANGED: 'audit.staff_changed',
  SETTINGS_CHANGED: 'audit.settings_changed',
  ROLE_PERMS_UPDATED: 'audit.role_perms_updated',
  ROLE_PERMS_RESET: 'audit.role_perms_reset'
};
