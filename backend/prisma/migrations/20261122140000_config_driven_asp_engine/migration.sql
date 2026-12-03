-- Config-driven ASP integration engine
-- Extends AspProvider / AspProviderApiConfig; adds audit + invoice historical pins.

ALTER TABLE [asp_providers] ADD [adapterMode] NVARCHAR(30) NOT NULL CONSTRAINT [asp_providers_adapterMode_df] DEFAULT 'CUSTOM';

ALTER TABLE [asp_provider_api_configs] ADD [httpMethod] NVARCHAR(10) NOT NULL CONSTRAINT [asp_provider_api_configs_httpMethod_df] DEFAULT 'POST';
ALTER TABLE [asp_provider_api_configs] ADD [authType] NVARCHAR(40) NOT NULL CONSTRAINT [asp_provider_api_configs_authType_df] DEFAULT 'NONE';
ALTER TABLE [asp_provider_api_configs] ADD [authConfigJson] NVARCHAR(max) NULL;
ALTER TABLE [asp_provider_api_configs] ADD [contentType] NVARCHAR(100) NOT NULL CONSTRAINT [asp_provider_api_configs_contentType_df] DEFAULT 'application/json';
ALTER TABLE [asp_provider_api_configs] ADD [retryMaxAttempts] INT NOT NULL CONSTRAINT [asp_provider_api_configs_retryMaxAttempts_df] DEFAULT 0;
ALTER TABLE [asp_provider_api_configs] ADD [retryBackoffMs] INT NOT NULL CONSTRAINT [asp_provider_api_configs_retryBackoffMs_df] DEFAULT 1000;
ALTER TABLE [asp_provider_api_configs] ADD [headerMappingsJson] NVARCHAR(max) NULL;
ALTER TABLE [asp_provider_api_configs] ADD [requestMappingJson] NVARCHAR(max) NULL;
ALTER TABLE [asp_provider_api_configs] ADD [responseMappingJson] NVARCHAR(max) NULL;
ALTER TABLE [asp_provider_api_configs] ADD [configVersion] INT NOT NULL CONSTRAINT [asp_provider_api_configs_configVersion_df] DEFAULT 1;

CREATE TABLE [asp_provider_config_audits] (
    [id] NVARCHAR(250) NOT NULL,
    [aspProviderId] NVARCHAR(250) NOT NULL,
    [apiConfigId] NVARCHAR(250) NULL,
    [action] NVARCHAR(50) NOT NULL,
    [actor] NVARCHAR(200) NOT NULL,
    [beforeJson] NVARCHAR(max) NULL,
    [afterJson] NVARCHAR(max) NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [asp_provider_config_audits_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [asp_provider_config_audits_pkey] PRIMARY KEY CLUSTERED ([id])
);

CREATE NONCLUSTERED INDEX [asp_provider_config_audits_aspProviderId_createdAt_idx]
ON [asp_provider_config_audits]([aspProviderId], [createdAt]);

ALTER TABLE [asp_provider_config_audits]
ADD CONSTRAINT [asp_provider_config_audits_aspProviderId_fkey]
FOREIGN KEY ([aspProviderId]) REFERENCES [asp_providers]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [asp_provider_config_audits]
ADD CONSTRAINT [asp_provider_config_audits_apiConfigId_fkey]
FOREIGN KEY ([apiConfigId]) REFERENCES [asp_provider_api_configs]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE [invoices] ADD [aspApiConfigId] NVARCHAR(250) NULL;
ALTER TABLE [invoices] ADD [aspConfigVersion] INT NULL;
ALTER TABLE [invoices] ADD [aspConfigSnapshot] NVARCHAR(max) NULL;

-- NOTE: adapterMode DEFAULT is already 'CUSTOM'. Do not UPDATE the new column
-- in the same SQL Server batch as ALTER TABLE ADD (error 207).
