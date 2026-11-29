import { Global, Module } from '@nestjs/common';

import { ObjectStorage } from './object-storage.js';

/** The object store for attachments and exports. */
@Global()
@Module({
  providers: [ObjectStorage],
  exports: [ObjectStorage],
})
export class StorageModule {}
