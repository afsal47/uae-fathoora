import { Module } from '@nestjs/common';
import { AspModule } from '../asp/asp.module';
import { AspApiConfigsController } from './asp-api-configs.controller';
import { AspApiConfigsService } from './asp-api-configs.service';

@Module({
  imports: [AspModule],
  controllers: [AspApiConfigsController],
  providers: [AspApiConfigsService],
  exports: [AspApiConfigsService],
})
export class AspApiConfigsModule {}
