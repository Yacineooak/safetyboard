import { Controller, Get, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';

import { RequireCapability } from '../auth/access-policy.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { OutsideTenantTransaction } from '../tenancy/request-transactions.js';
import { UploadRateLimit } from '../throttling/request-throttler.guard.js';
import {
  attachmentListSchema,
  attachmentSchema,
  downloadSchema,
  type AttachmentDto,
  type AttachmentList,
  type DownloadDto,
} from './attachments.schemas.js';
import { AttachmentsService, type UploadedFile as Upload } from './attachments.service.js';
import { MAX_ATTACHMENT_BYTES } from './file-checks.js';

const idParam = z.uuid();

/**
 * Multer keeps the file in memory and stops reading at the limit (413). Exactly one part, the
 * file itself: no other fields, so nothing else in the body needs validating. File names are
 * read as UTF-8 (busboy's default is Latin-1, which garbles anything beyond ASCII).
 */
const UPLOAD_LIMITS = {
  limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1, fields: 0, parts: 1, headerPairs: 20 },
  defParamCharset: 'utf8',
};

@ApiTags('attachments')
@ApiProblemResponses(429, 500)
@Controller()
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Get('incidents/:incidentId/attachments')
  @RequireCapability('read')
  @ApiOperation({ summary: "List an incident's attachments, oldest first" })
  @ApiOkResponse({ description: 'The attachments.', standardSchema: attachmentListSchema })
  @ApiProblemResponses(400, 404)
  list(@Param('incidentId', { schema: idParam }) incidentId: string): Promise<AttachmentList> {
    return this.attachments.list(incidentId);
  }

  @Post('incidents/:incidentId/attachments')
  @RequireCapability('incident:edit')
  @UploadRateLimit()
  @OutsideTenantTransaction()
  @UseInterceptors(FileInterceptor('file', UPLOAD_LIMITS))
  @ApiOperation({
    summary: 'Attach a PNG, JPEG or PDF file (up to 10 MiB) to an incident',
    description:
      'multipart/form-data with one part named "file". The type is judged from the content, ' +
      'never from the declared type; a name whose extension contradicts the content is ' +
      'refused. Same permission as editing the incident.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ description: 'The stored attachment.', standardSchema: attachmentSchema })
  @ApiProblemResponses(400, 404, 409, 413, 415)
  upload(
    @Param('incidentId', { schema: idParam }) incidentId: string,
    @UploadedFile() file: Upload | undefined,
  ): Promise<AttachmentDto> {
    return this.attachments.upload(incidentId, file);
  }

  @Get('attachments/:id/download')
  @RequireCapability('read')
  @ApiOperation({
    summary: 'A short-lived download URL for an attachment',
    description: 'The URL is presigned for this file only and expires after a few minutes.',
  })
  @ApiOkResponse({ description: 'Where to download the file.', standardSchema: downloadSchema })
  @ApiProblemResponses(400, 404)
  download(@Param('id', { schema: idParam }) id: string): Promise<DownloadDto> {
    return this.attachments.download(id);
  }
}
