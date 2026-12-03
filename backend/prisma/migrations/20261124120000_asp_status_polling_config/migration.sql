-- Configuration-driven ASP status polling
-- Adds status-specific HTTP method, content type, header and request mappings.
-- Defaults preserve existing GET-based status polling behavior.

ALTER TABLE [asp_provider_api_configs] ADD [statusHttpMethod] NVARCHAR(10) NOT NULL CONSTRAINT [asp_provider_api_configs_statusHttpMethod_df] DEFAULT 'GET';
ALTER TABLE [asp_provider_api_configs] ADD [statusContentType] NVARCHAR(100) NOT NULL CONSTRAINT [asp_provider_api_configs_statusContentType_df] DEFAULT 'application/json';
ALTER TABLE [asp_provider_api_configs] ADD [statusHeaderMappingsJson] NVARCHAR(max) NULL;
ALTER TABLE [asp_provider_api_configs] ADD [statusRequestMappingJson] NVARCHAR(max) NULL;
