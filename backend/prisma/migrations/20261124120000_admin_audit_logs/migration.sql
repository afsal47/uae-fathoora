-- Hub-wide admin audit logs for settings / PINT / ops changes (no secrets).

CREATE TABLE [admin_audit_logs] (
    [id] NVARCHAR(250) NOT NULL,
    [category] NVARCHAR(50) NOT NULL,
    [action] NVARCHAR(80) NOT NULL,
    [actor] NVARCHAR(200) NOT NULL,
    [targetType] NVARCHAR(80) NULL,
    [targetId] NVARCHAR(250) NULL,
    [summary] NVARCHAR(500) NULL,
    [beforeJson] NVARCHAR(max) NULL,
    [afterJson] NVARCHAR(max) NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [admin_audit_logs_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [admin_audit_logs_pkey] PRIMARY KEY CLUSTERED ([id])
);

CREATE NONCLUSTERED INDEX [admin_audit_logs_category_createdAt_idx]
ON [admin_audit_logs]([category], [createdAt]);

CREATE NONCLUSTERED INDEX [admin_audit_logs_createdAt_idx]
ON [admin_audit_logs]([createdAt]);
