-- Configuration versioning + PINT-AE rule packs + invoice submission archive
-- SQL Server: do not reference newly ADDed columns in the same batch;
-- wrap those statements in EXEC(...).

CREATE TABLE [asp_provider_api_config_versions] (
    [id] NVARCHAR(250) NOT NULL,
    [apiConfigId] NVARCHAR(250) NOT NULL,
    [version] INT NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [asp_provider_api_config_versions_status_df] DEFAULT 'ACTIVE',
    [snapshotJson] NVARCHAR(max) NOT NULL,
    [createdBy] NVARCHAR(200) NOT NULL,
    [activatedAt] DATETIME2 NULL,
    [retiredAt] DATETIME2 NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [asp_provider_api_config_versions_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [asp_provider_api_config_versions_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [asp_provider_api_config_versions_apiConfigId_version_key] UNIQUE NONCLUSTERED ([apiConfigId], [version])
);

CREATE NONCLUSTERED INDEX [asp_provider_api_config_versions_apiConfigId_status_idx]
ON [asp_provider_api_config_versions]([apiConfigId], [status]);

ALTER TABLE [asp_provider_api_config_versions]
ADD CONSTRAINT [asp_provider_api_config_versions_apiConfigId_fkey]
FOREIGN KEY ([apiConfigId]) REFERENCES [asp_provider_api_configs]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [asp_provider_api_configs] ADD [activeVersionId] NVARCHAR(250) NULL;

CREATE TABLE [asp_connection_versions] (
    [id] NVARCHAR(250) NOT NULL,
    [aspConnectionId] NVARCHAR(250) NOT NULL,
    [version] INT NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [asp_connection_versions_status_df] DEFAULT 'ACTIVE',
    [aspProviderId] NVARCHAR(250) NOT NULL,
    [environment] NVARCHAR(20) NOT NULL,
    [connectionStatus] NVARCHAR(20) NOT NULL,
    [credentialKeysJson] NVARCHAR(max) NOT NULL,
    [credentialRevision] INT NOT NULL,
    [metaJson] NVARCHAR(max) NULL,
    [createdBy] NVARCHAR(200) NOT NULL,
    [activatedAt] DATETIME2 NULL,
    [retiredAt] DATETIME2 NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [asp_connection_versions_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [asp_connection_versions_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [asp_connection_versions_aspConnectionId_version_key] UNIQUE NONCLUSTERED ([aspConnectionId], [version])
);

CREATE NONCLUSTERED INDEX [asp_connection_versions_aspConnectionId_status_idx]
ON [asp_connection_versions]([aspConnectionId], [status]);

ALTER TABLE [asp_connection_versions]
ADD CONSTRAINT [asp_connection_versions_aspConnectionId_fkey]
FOREIGN KEY ([aspConnectionId]) REFERENCES [asp_connections]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [asp_connections] ADD [connectionVersion] INT NOT NULL CONSTRAINT [asp_connections_connectionVersion_df] DEFAULT 1;
ALTER TABLE [asp_connections] ADD [credentialRevision] INT NOT NULL CONSTRAINT [asp_connections_credentialRevision_df] DEFAULT 1;
ALTER TABLE [asp_connections] ADD [activeVersionId] NVARCHAR(250) NULL;

CREATE TABLE [asp_connection_audits] (
    [id] NVARCHAR(250) NOT NULL,
    [aspConnectionId] NVARCHAR(250) NOT NULL,
    [action] NVARCHAR(50) NOT NULL,
    [actor] NVARCHAR(200) NOT NULL,
    [beforeJson] NVARCHAR(max) NULL,
    [afterJson] NVARCHAR(max) NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [asp_connection_audits_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [asp_connection_audits_pkey] PRIMARY KEY CLUSTERED ([id])
);

CREATE NONCLUSTERED INDEX [asp_connection_audits_aspConnectionId_createdAt_idx]
ON [asp_connection_audits]([aspConnectionId], [createdAt]);

ALTER TABLE [asp_connection_audits]
ADD CONSTRAINT [asp_connection_audits_aspConnectionId_fkey]
FOREIGN KEY ([aspConnectionId]) REFERENCES [asp_connections]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE TABLE [pint_ae_rule_packs] (
    [id] NVARCHAR(250) NOT NULL,
    [release] NVARCHAR(20) NOT NULL,
    [pintGeneral] NVARCHAR(20) NOT NULL,
    [customizationBilling] NVARCHAR(200) NOT NULL,
    [customizationSelfBilling] NVARCHAR(200) NOT NULL,
    [profileBilling] NVARCHAR(200) NOT NULL,
    [profileSelfBilling] NVARCHAR(200) NOT NULL,
    [builderCodeVersion] NVARCHAR(50) NOT NULL,
    [schematronHash] NVARCHAR(128) NULL,
    [isActive] BIT NOT NULL CONSTRAINT [pint_ae_rule_packs_isActive_df] DEFAULT 0,
    [activatedAt] DATETIME2 NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [pint_ae_rule_packs_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [pint_ae_rule_packs_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [pint_ae_rule_packs_release_key] UNIQUE NONCLUSTERED ([release])
);

CREATE NONCLUSTERED INDEX [pint_ae_rule_packs_isActive_idx]
ON [pint_ae_rule_packs]([isActive]);

INSERT INTO [pint_ae_rule_packs] (
  [id], [release], [pintGeneral],
  [customizationBilling], [customizationSelfBilling],
  [profileBilling], [profileSelfBilling],
  [builderCodeVersion], [isActive], [activatedAt], [createdAt], [updatedAt]
) VALUES (
  'pint-ae-1-0-5',
  '1.0.5',
  '1.1.4',
  'urn:peppol:pint:billing-1@ae-1',
  'urn:peppol:pint:selfbilling-1@ae-1',
  'urn:peppol:bis:billing',
  'urn:peppol:bis:selfbilling',
  'hub-pint-ae-1',
  1,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
);

ALTER TABLE [invoices] ADD [aspApiConfigVersionId] NVARCHAR(250) NULL;
ALTER TABLE [invoices] ADD [aspConnectionVersionId] NVARCHAR(250) NULL;
ALTER TABLE [invoices] ADD [pintRulePackId] NVARCHAR(250) NULL;
ALTER TABLE [invoices] ADD [pintAeRelease] NVARCHAR(20) NULL;
ALTER TABLE [invoices] ADD [customizationId] NVARCHAR(200) NULL;
ALTER TABLE [invoices] ADD [profileId] NVARCHAR(200) NULL;

CREATE TABLE [invoice_submissions] (
    [id] NVARCHAR(250) NOT NULL,
    [invoiceId] INT NOT NULL,
    [attemptNo] INT NOT NULL,
    [status] NVARCHAR(50) NOT NULL,
    [aspApiConfigVersionId] NVARCHAR(250) NULL,
    [aspConnectionVersionId] NVARCHAR(250) NULL,
    [pintRulePackId] NVARCHAR(250) NULL,
    [customizationId] NVARCHAR(200) NULL,
    [profileId] NVARCHAR(200) NULL,
    [pintAeRelease] NVARCHAR(20) NULL,
    [xml] NVARCHAR(max) NULL,
    [payloadJson] NVARCHAR(max) NULL,
    [aspResponse] NVARCHAR(max) NULL,
    [errorMessage] NVARCHAR(2000) NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [invoice_submissions_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [invoice_submissions_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [invoice_submissions_invoiceId_attemptNo_key] UNIQUE NONCLUSTERED ([invoiceId], [attemptNo])
);

CREATE NONCLUSTERED INDEX [invoice_submissions_invoiceId_createdAt_idx]
ON [invoice_submissions]([invoiceId], [createdAt]);

ALTER TABLE [invoice_submissions]
ADD CONSTRAINT [invoice_submissions_invoiceId_fkey]
FOREIGN KEY ([invoiceId]) REFERENCES [invoices]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- FKs / backfills that touch newly ADDed columns must run via EXEC (new batch).
EXEC(N'
ALTER TABLE [invoice_submissions]
ADD CONSTRAINT [invoice_submissions_aspApiConfigVersionId_fkey]
FOREIGN KEY ([aspApiConfigVersionId]) REFERENCES [asp_provider_api_config_versions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [invoice_submissions]
ADD CONSTRAINT [invoice_submissions_aspConnectionVersionId_fkey]
FOREIGN KEY ([aspConnectionVersionId]) REFERENCES [asp_connection_versions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [invoice_submissions]
ADD CONSTRAINT [invoice_submissions_pintRulePackId_fkey]
FOREIGN KEY ([pintRulePackId]) REFERENCES [pint_ae_rule_packs]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [invoices]
ADD CONSTRAINT [invoices_aspApiConfigVersionId_fkey]
FOREIGN KEY ([aspApiConfigVersionId]) REFERENCES [asp_provider_api_config_versions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [invoices]
ADD CONSTRAINT [invoices_aspConnectionVersionId_fkey]
FOREIGN KEY ([aspConnectionVersionId]) REFERENCES [asp_connection_versions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [invoices]
ADD CONSTRAINT [invoices_pintRulePackId_fkey]
FOREIGN KEY ([pintRulePackId]) REFERENCES [pint_ae_rule_packs]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
');

EXEC(N'
INSERT INTO [asp_provider_api_config_versions] (
  [id], [apiConfigId], [version], [status], [snapshotJson], [createdBy], [activatedAt], [createdAt]
)
SELECT
  CONCAT(''cfgver-'', [id]),
  [id],
  [configVersion],
  ''ACTIVE'',
  CONCAT(
    ''{"version":'', CAST([configVersion] AS NVARCHAR(20)),
    '',"apiConfigId":"'', [id], ''"'',
    '',"environment":"'', REPLACE([environment], ''"'', ''''), ''"'',
    '',"baseUrl":'', CASE WHEN [baseUrl] IS NULL THEN ''null'' ELSE CONCAT(''"'', REPLACE([baseUrl], ''"'', ''\"''), ''"'') END,
    '',"loginPath":'', CASE WHEN [loginPath] IS NULL THEN ''null'' ELSE CONCAT(''"'', REPLACE([loginPath], ''"'', ''\"''), ''"'') END,
    '',"invoiceSubmitPath":'', CASE WHEN [invoiceSubmitPath] IS NULL THEN ''null'' ELSE CONCAT(''"'', REPLACE([invoiceSubmitPath], ''"'', ''\"''), ''"'') END,
    '',"statusPath":'', CASE WHEN [statusPath] IS NULL THEN ''null'' ELSE CONCAT(''"'', REPLACE([statusPath], ''"'', ''\"''), ''"'') END,
    '',"httpMethod":"'', [httpMethod], ''"'',
    '',"authType":"'', [authType], ''"'',
    '',"contentType":"'', REPLACE([contentType], ''"'', ''''), ''"'',
    '',"timeoutMs":'', CAST([timeoutMs] AS NVARCHAR(20)),
    '',"retryMaxAttempts":'', CAST([retryMaxAttempts] AS NVARCHAR(20)),
    '',"retryBackoffMs":'', CAST([retryBackoffMs] AS NVARCHAR(20)),
    '',"capturedAt":"'', CONVERT(VARCHAR(33), SYSUTCDATETIME(), 127), ''Z"'',
    '',"backfill":true}''
  ),
  ''migration'',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM [asp_provider_api_configs];

UPDATE c
SET c.[activeVersionId] = v.[id]
FROM [asp_provider_api_configs] c
INNER JOIN [asp_provider_api_config_versions] v ON v.[apiConfigId] = c.[id] AND v.[status] = ''ACTIVE'';
');

EXEC(N'
INSERT INTO [asp_connection_versions] (
  [id], [aspConnectionId], [version], [status], [aspProviderId], [environment],
  [connectionStatus], [credentialKeysJson], [credentialRevision], [metaJson],
  [createdBy], [activatedAt], [createdAt]
)
SELECT
  CONCAT(''connver-'', c.[id]),
  c.[id],
  1,
  ''ACTIVE'',
  c.[aspProviderId],
  c.[environment],
  c.[status],
  ISNULL((
    SELECT CONCAT(''['', STRING_AGG(CONCAT(''"'', REPLACE(cred.[key], ''"'', ''''), ''"''), '',''), '']'')
    FROM [asp_credentials] cred
    WHERE cred.[aspConnectionId] = c.[id]
  ), ''[]''),
  1,
  NULL,
  ''migration'',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM [asp_connections] c;

UPDATE c
SET c.[activeVersionId] = v.[id],
    c.[connectionVersion] = 1,
    c.[credentialRevision] = 1
FROM [asp_connections] c
INNER JOIN [asp_connection_versions] v ON v.[aspConnectionId] = c.[id] AND v.[status] = ''ACTIVE'';
');
