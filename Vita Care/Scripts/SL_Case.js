/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @fileName SL_Create_Support_Case.js
 */
define(['N/record', 'N/search', 'N/log', 'N/file', 'N/https', 'N/encode'],
    function (record, search, log, file, https, encode) {

        function parseBoolean(value) {
            if (value === undefined || value === null || value === '') {
                return false;
            }
            if (value === true || value === false) {
                return value;
            }
            var str = String(value).trim().toLowerCase();
            if (str === 'true') {
                return true;
            }
            if (str === 'false') {
                return false;
            }
            return null;
        }

        function onRequest(context) {
            try {
                log.debug('onRequest', 'Request received');

                if (context.request.headers.token != 'cd7f72c0851d4366a261005b3783908e') {
                    log.error('Token Validation', 'Invalid token');
                    return context.response.write('wrong token');
                }

                var request;
                try {
                    request = JSON.parse(context.request.body);
                } catch (e) {
                    log.error('Invalid JSON', e);
                    return context.response.write('Invalid JSON body');
                }

                log.debug('Request Body', request);

                // Source validation (Magento / Odoo) - exactly one must be true
                var fromMagento = parseBoolean(request.custevent_vs_created_from_magento);
                var fromOdoo = parseBoolean(request.custevent_vs_createdfromodoo);

                if (fromMagento === null) {
                    return context.response.write('custevent_vs_created_from_magento must be true or false');
                }
                if (fromOdoo === null) {
                    return context.response.write('custevent_vs_createdfromodoo must be true or false');
                }
                if (fromMagento && fromOdoo) {
                    return context.response.write('custevent_vs_created_from_magento and custevent_vs_createdfromodoo cannot both be true');
                }
                if (!fromMagento && !fromOdoo) {
                    return context.response.write('One of custevent_vs_created_from_magento or custevent_vs_createdfromodoo must be true');
                }

                log.debug('Case Source', { fromMagento: fromMagento, fromOdoo: fromOdoo });

                var Case = record.create({ type: 'supportcase' });

                Case.setValue({ fieldId: 'customform', value: 310 }); // External Case
                Case.setValue({ fieldId: 'custevent_vs_created_from_magento', value: fromMagento });
                Case.setValue({ fieldId: 'custevent_vs_createdfromodoo', value: fromOdoo });
                Case.setValue({ fieldId: 'custevent7', value: false });

                // Subject
                if (!request.hasOwnProperty('subject') || !request.subject) {
                    return context.response.write('Subject is mandatory');
                }
                Case.setValue({ fieldId: 'title', value: request.subject });

                // Customer by Name
                if (request.hasOwnProperty('Name')) {
                    var custResults = search.create({
                        type: "customer",
                        filters: [["entityid", "is", request.Name]],
                        columns: [
                            search.createColumn({ name: 'custentitycus_reg_id_001' })
                        ]
                    }).run().getRange({ start: 0, end: 1 });

                    log.debug('custResults', custResults);

                    if (custResults && custResults.length > 0) {

                        Case.setValue({ fieldId: 'company', value: custResults[0].id });

                        var customerRegion = custResults[0].getValue({ name: 'custentitycus_reg_id_001' });
                        log.debug('customerRegion', customerRegion);
                        if (customerRegion) {
                            Case.setValue({ fieldId: 'custevent_vs_customer_region', value: customerRegion });
                        }

                    } else {
                        return context.response.write('Customer not found');
                    }
                } else {
                    return context.response.write('Customer name is mandatory');
                }

                if (request.Email && request.Email.trim() !== "") {
                    Case.setValue({ fieldId: 'email', value: request.Email });
                }

                // Company-specific email override (runs after the request email so it takes precedence)
                var selectedCompanyId = Case.getValue({ fieldId: 'company' });
                if (String(selectedCompanyId) === '55798') {
                    Case.setValue({ fieldId: 'email', value: 'data.warehouse@ibrand.sa' });
                    log.debug('Email Override', 'Company 55798 -> data.warehouse@ibrand.sa');
                }

                if (request.Phone) {
                    Case.setValue({ fieldId: 'phone', value: request.Phone });
                }
                if (request.Message) {
                    Case.setValue({ fieldId: 'incomingmessage', value: request.Message });
                }
                if (request.CaseType) {
                    Case.setValue({ fieldId: 'custevent_vs_casetype', value: request.CaseType });
                }
                if (request.UserName) {
                    Case.setValue({ fieldId: 'custevent_vs_pos_username', value: request.UserName });
                }
                if (request.Address) {
                    Case.setValue({ fieldId: 'custevent_vs_address', value: request.Address });
                }
                if (request.CaseCategory) {
                    Case.setValue({ fieldId: 'custevent2', value: request.CaseCategory });
                }
                if (request.CaseSubCategory) {
                    Case.setValue({ fieldId: 'custevent3', value: request.CaseSubCategory });
                }
                if (request.Rating) {
                    Case.setValue({ fieldId: 'custevent8', value: request.Rating });
                }

                // Attachment
                if (request.Attachment && request.Attachment.trim() !== "") {
                    try {
                        var response = https.get({ url: request.Attachment });

                        // Determine filename
                        var fileName = 'Attachment_' + new Date().getTime();
                        var urlParts = request.Attachment.split('/');
                        if (urlParts.length > 0) {
                            fileName = urlParts[urlParts.length - 1];
                        }
                        var fileExtension = fileName.split('.').pop().toLowerCase();

                        var fileType;
                        switch (fileExtension) {
                            case 'jpg':
                            case 'jpeg': fileType = file.Type.JPGIMAGE; break;
                            case 'png': fileType = file.Type.PNGIMAGE; break;
                            case 'gif': fileType = file.Type.GIFIMAGE; break;
                            case 'pdf': fileType = file.Type.PDF; break;
                            case 'xlsx': fileType = file.Type.EXCEL; break;
                            case 'docx': fileType = file.Type.WORD; break;
                            case 'txt': fileType = file.Type.PLAINTEXT; break;
                            case 'csv': fileType = file.Type.CSV; break;
                            case 'zip': fileType = file.Type.ZIP; break;
                            default: throw new Error('Unsupported file extension: ' + fileExtension);
                        }

                        // Convert to base64
                        var base64Contents = encode.convert({
                            string: response.body,
                            inputEncoding: encode.Encoding.BASE_64,
                            outputEncoding: encode.Encoding.BASE_64
                        });

                        var fileObj = file.create({
                            name: 'Attachment_' + new Date().getTime() + '.' + fileExtension,
                            fileType: fileType,
                            contents: base64Contents,
                            folder: 936619
                        });
                        var fileId = fileObj.save();

                        // Save file reference
                        Case.setValue({ fieldId: 'custevent_vc_pmt_meth', value: fileId });
                    } catch (e) {
                        log.error('Attachment Error', e);
                    }
                }

                // Branch
                if (request.custevent_vs_casebranch) {
                    var branchInternalId = request.custevent_vs_casebranch;
                    Case.setValue({ fieldId: 'custevent_vs_casebranch', value: branchInternalId });
                }

                // Invoice
                if (request.InvoiceCode) {
                    try {
                        log.debug('Invoice Search', 'Searching InvoiceCode: ' + request.InvoiceCode);

                        var invoiceResults = search.create({
                            type: search.Type.INVOICE,
                            filters: [
                                ['tranid', 'is', request.InvoiceCode],
                                'AND',
                                ['mainline', 'is', 'T']
                            ],
                            columns: [
                                search.createColumn({ name: 'internalid' }),
                                search.createColumn({ name: 'tranid' }),
                                search.createColumn({ name: 'location' })
                            ]
                        }).run().getRange({
                            start: 0,
                            end: 1
                        });

                        log.debug('Invoice Search Results', invoiceResults);

                        if (invoiceResults && invoiceResults.length > 0) {

                            var invoiceInternalId = invoiceResults[0].id;

                            var invoiceLocation = invoiceResults[0].getValue({
                                name: 'location'
                            });

                            log.debug('Invoice Found', {
                                invoiceCode: request.InvoiceCode,
                                invoiceInternalId: invoiceInternalId,
                                invoiceLocation: invoiceLocation
                            });

                            // Set Invoice on Case
                            Case.setValue({
                                fieldId: 'custevent_vs_case_invoice',
                                value: invoiceInternalId
                            });

                            log.debug('Invoice Set on Case', invoiceInternalId);

                            // Set Invoice Location on Case
                            if (invoiceLocation) {
                                Case.setValue({
                                    fieldId: 'custevent_vs_case_warehouse',
                                    value: invoiceLocation
                                });

                                log.debug('Invoice Location Set on Case', {
                                    fieldId: 'custevent_vs_case_warehouse',
                                    locationInternalId: invoiceLocation
                                });
                            } else {
                                log.debug(
                                    'Invoice Location',
                                    'Invoice does not have a location'
                                );
                            }

                        } else {
                            log.error(
                                'Invoice Not Found',
                                'InvoiceCode: ' + request.InvoiceCode
                            );

                            return context.response.write(
                                'Invoice not found: ' + request.InvoiceCode
                            );
                        }

                    } catch (e) {
                        log.error('Invoice Search Error', {
                            name: e.name,
                            message: e.message,
                            stack: e.stack
                        });

                        return context.response.write(
                            'Error while searching for invoice: ' + (e.message || e)
                        );
                    }
                }

                if (request.priority) {
                    Case.setValue({ fieldId: 'priority', value: request.priority });
                }

                Case.setValue({ fieldId: 'status', value: 1 });

                var CaseId = Case.save({ enableSourcing: true, ignoreMandatoryFields: true });
                log.debug('Case Saved', 'Case ID: ' + CaseId);

                // Get Case Number
                var caseNumberValue = '';
                search.create({
                    type: 'supportcase',
                    filters: [['internalid', 'is', CaseId]],
                    columns: ['casenumber']
                }).run().each(function (result) {
                    caseNumberValue = result.getValue('casenumber');
                    return false;
                });

                var responseObj = {
                    code: 200,
                    status: "SUCCESS",
                    message: 'Case Created with ID of ' + CaseId + ' Case Number is: ' + caseNumberValue,
                    caseNumber: caseNumberValue
                };

                log.debug('Response', responseObj);
                context.response.write(JSON.stringify(responseObj));

            } catch (e) {
                log.error('Error', e);
                context.response.write(JSON.stringify({
                    code: 500,
                    status: "ERROR",
                    message: e.message || e
                }));
            }
        }

        return {
            onRequest: onRequest
        };

    });