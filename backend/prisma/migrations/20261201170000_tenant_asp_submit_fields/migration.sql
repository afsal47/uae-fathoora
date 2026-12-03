BEGIN TRY

BEGIN TRAN;

-- Evatra submit metadata on tenant (no longer hardcoded in adapter).
ALTER TABLE [dbo].[tenants] ADD [aspInvoiceType] NVARCHAR(50) NOT NULL CONSTRAINT [tenants_aspInvoiceType_df] DEFAULT 'UAE_PINT';
ALTER TABLE [dbo].[tenants] ADD [aspBusinessType] NVARCHAR(50) NOT NULL CONSTRAINT [tenants_aspBusinessType_df] DEFAULT 'B2B';
ALTER TABLE [dbo].[tenants] ADD [aspInvoiceSource] NVARCHAR(50) NOT NULL CONSTRAINT [tenants_aspInvoiceSource_df] DEFAULT 'ERP';

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
