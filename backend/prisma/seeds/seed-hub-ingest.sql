/*
  Seed: HUB_INGEST (source system → hub only, no ASP outbound)

  What this does:
  1. Inserts / updates ASP provider code HUB_INGEST (ACTIVE, CUSTOM)
  2. Ensures SANDBOX + PRODUCTION api_config rows with no baseUrl/paths
  3. Deactivates legacy MOCK_ASP_B provider
  4. Repoints any ACTIVE MOCK_ASP_B connections to HUB_INGEST

  Preferred (from backend/):
    npm run prisma:seed:hub-ingest

  Or manually:
    sqlcmd -S <server> -d <database> -i backend/prisma/seeds/seed-hub-ingest.sql

  Also set in backend/.env:
    HUB_INGEST_ENABLED=true
*/

SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRAN;

DECLARE @now DATETIME2 = SYSUTCDATETIME();
DECLARE @hubId NVARCHAR(250);
DECLARE @mockId NVARCHAR(250);

-- ---------------------------------------------------------------------------
-- 1) Upsert HUB_INGEST provider
-- ---------------------------------------------------------------------------
SELECT @hubId = [id]
FROM [dbo].[asp_providers]
WHERE UPPER(LTRIM(RTRIM([code]))) = N'HUB_INGEST';

IF @hubId IS NULL
BEGIN
  SET @hubId = LOWER(CONVERT(NVARCHAR(36), NEWID()));

  INSERT INTO [dbo].[asp_providers]
    ([id], [code], [name], [status], [adapterMode], [createdAt], [updatedAt])
  VALUES
    (
      @hubId,
      N'HUB_INGEST',
      N'Hub ingest (source → hub only)',
      N'ACTIVE',
      N'CUSTOM',
      @now,
      @now
    );
END
ELSE
BEGIN
  UPDATE [dbo].[asp_providers]
  SET
    [name] = N'Hub ingest (source → hub only)',
    [status] = N'ACTIVE',
    [adapterMode] = N'CUSTOM',
    [updatedAt] = @now
  WHERE [id] = @hubId;
END

-- ---------------------------------------------------------------------------
-- 2) Ensure env api configs (no outbound ASP URLs)
-- ---------------------------------------------------------------------------
IF NOT EXISTS (
  SELECT 1 FROM [dbo].[asp_provider_api_configs]
  WHERE [aspProviderId] = @hubId AND [environment] = N'SANDBOX'
)
BEGIN
  INSERT INTO [dbo].[asp_provider_api_configs]
    (
      [id], [aspProviderId], [environment],
      [baseUrl], [loginPath], [invoiceSubmitPath], [statusPath],
      [timeoutMs], [isActive], [authType], [httpMethod],
      [createdAt], [updatedAt]
    )
  VALUES
    (
      LOWER(CONVERT(NVARCHAR(36), NEWID())),
      @hubId,
      N'SANDBOX',
      NULL, NULL, NULL, NULL,
      30000, 1, N'NONE', N'POST',
      @now, @now
    );
END

IF NOT EXISTS (
  SELECT 1 FROM [dbo].[asp_provider_api_configs]
  WHERE [aspProviderId] = @hubId AND [environment] = N'PRODUCTION'
)
BEGIN
  INSERT INTO [dbo].[asp_provider_api_configs]
    (
      [id], [aspProviderId], [environment],
      [baseUrl], [loginPath], [invoiceSubmitPath], [statusPath],
      [timeoutMs], [isActive], [authType], [httpMethod],
      [createdAt], [updatedAt]
    )
  VALUES
    (
      LOWER(CONVERT(NVARCHAR(36), NEWID())),
      @hubId,
      N'PRODUCTION',
      NULL, NULL, NULL, NULL,
      30000, 1, N'NONE', N'POST',
      @now, @now
    );
END

-- ---------------------------------------------------------------------------
-- 3) Deactivate legacy MOCK_ASP_B and repoint connections
-- ---------------------------------------------------------------------------
SELECT @mockId = [id]
FROM [dbo].[asp_providers]
WHERE UPPER(LTRIM(RTRIM([code]))) = N'MOCK_ASP_B';

IF @mockId IS NOT NULL
BEGIN
  UPDATE [dbo].[asp_connections]
  SET
    [aspProviderId] = @hubId,
    [updatedAt] = @now
  WHERE [aspProviderId] = @mockId;

  UPDATE [dbo].[asp_providers]
  SET
    [status] = N'INACTIVE',
    [updatedAt] = @now
  WHERE [id] = @mockId;
END

COMMIT TRAN;

PRINT N'HUB_INGEST seed committed.';
PRINT N'HUB_INGEST provider id: ' + ISNULL(@hubId, N'(missing)');
PRINT N'Legacy MOCK_ASP_B id: ' + ISNULL(@mockId, N'(none)');
