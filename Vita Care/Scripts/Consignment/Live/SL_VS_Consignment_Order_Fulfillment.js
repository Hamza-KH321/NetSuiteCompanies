/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @fileName SL || Consigment Order Fulfillment
 */

define(['N/record', 'N/search', 'N/log'],
    function (record, search, log) {

        function isNullObject(obj) {
            try {
                if (obj == null) {
                    return true;
                }
                return String(obj).indexOf('ScriptNullObject') != -1;
            } catch (err) {
                return false;
            }
        }

        function getErrorMessage(e) {
            try {

                if (e == null) {
                    return 'Unknown error: Empty error object';
                }

                if (typeof e == 'string') {
                    return e;
                }

                if (isNullObject(e)) {
                    return 'NetSuite returned a null object (a record, subrecord or field was not available)';
                }

                if (e.message && typeof e.message == 'string') {
                    return e.message;
                }

                if (e.name && typeof e.name == 'string') {
                    return e.name;
                }

                var errorJson = JSON.stringify(e);

                if (errorJson && errorJson != '{}') {
                    return errorJson;
                }

                return String(e);

            } catch (error) {
                return 'Unable to extract error message: ' + String(error);
            }
        }

        function onRequest(context) {

            var currentErrorItem = {
                sku: '',
                productName: ''
            };

            var soNumber = '';
            var currentStep = 'Init';

            try {

                log.debug('START', 'Suitelet Triggered');

                if (context.request.method != 'POST') {
                    context.response.write(JSON.stringify({
                        success: false,
                        message: 'Only POST allowed'
                    }));
                    return;
                }

                var body = context.request.body;
                log.debug('Request Body', body);

                currentStep = 'Parse Request Body';

                var requestData = JSON.parse(body);

                soNumber = requestData.soNumber;
                var items = requestData.items;

                if (!soNumber || !items || !items.length) {
                    throw 'Missing required parameters';
                }

                // =====================================
                // Map Item Name → Internal ID
                // =====================================

                currentStep = 'Map Item Names';

                var itemNameToIdMap = {};
                var itemDisplayNameMap = {};

                try {

                    var itemFilters = [];

                    for (var i = 0; i < items.length; i++) {

                        if (i > 0) {
                            itemFilters.push('OR');
                        }

                        itemFilters.push(['itemid', 'is', items[i].item]);
                    }

                    var itemSearch = search.create({
                        type: search.Type.ITEM,
                        filters: itemFilters,
                        columns: ['internalid', 'itemid', 'displayname']
                    });

                    itemSearch.run().each(function (result) {

                        var name = result.getValue('itemid');
                        var id = result.getValue('internalid');
                        var displayName = result.getValue('displayname') || name;

                        itemNameToIdMap[name] = id;
                        itemDisplayNameMap[name] = displayName;

                        log.debug('Item Details Mapped', {
                            sku: name,
                            productName: displayName,
                            internalId: id
                        });
                        return true;
                    });

                    // log.debug('Item Map', itemNameToIdMap);

                } catch (e) {
                    log.error('Item Mapping Error', getErrorMessage(e));
                    throw e;
                }

                // =====================================
                // Get Sales Order Internal ID
                // =====================================

                currentStep = 'Find Sales Order';

                var soSearch = search.create({
                    type: search.Type.SALES_ORDER,
                    filters: [['tranid', 'is', soNumber]],
                    columns: ['internalid']
                });

                var soResult = soSearch.run().getRange({ start: 0, end: 1 });

                if (!soResult || !soResult.length) {
                    throw 'Sales Order not found';
                }

                var soId = soResult[0].getValue('internalid');
                // log.debug('Sales Order ID', soId);

                // =====================================
                // Transform SO → Item Fulfillment
                // =====================================

                currentStep = 'Transform SO to Item Fulfillment';

                var ifRecord = record.transform({
                    fromType: record.Type.SALES_ORDER,
                    fromId: soId,
                    toType: record.Type.ITEM_FULFILLMENT,
                    isDynamic: true
                });

                ifRecord.setValue({
                    fieldId: 'shipstatus',
                    value: 'C'
                });

                log.debug('Item Fulfillment Created', 'Dynamic Mode');

                // =====================================
                // Collect All Lots
                // =====================================

                currentStep = 'Collect Lot Numbers';

                var allLotNumbers = [];

                for (var i = 0; i < items.length; i++) {

                    var invList = items[i].inventory;

                    if (invList && invList.length) {

                        for (var j = 0; j < invList.length; j++) {

                            var lotNum = invList[j].receiptinventorynumber;

                            if (allLotNumbers.indexOf(lotNum) == -1) {
                                allLotNumbers.push(lotNum);
                            }
                        }
                    }
                }

                // log.debug('All Lot Numbers', allLotNumbers);

                // =====================================
                // Build Item IDs for Lot Search
                // =====================================

                var itemIds = [];

                for (var i = 0; i < items.length; i++) {

                    var mappedId = itemNameToIdMap[items[i].item];

                    if (mappedId && itemIds.indexOf(mappedId) == -1) {
                        itemIds.push(mappedId);
                    }
                }

                // =====================================
                // Lot Search
                // =====================================

                currentStep = 'Lot Search';

                var lotMap = {};

                if (allLotNumbers.length) {

                    var lotFilters = [];

                    for (var i = 0; i < allLotNumbers.length; i++) {

                        if (i > 0) {
                            lotFilters.push('OR');
                        }

                        lotFilters.push(['inventorynumber', 'is', allLotNumbers[i]]);
                    }

                    if (itemIds.length) {
                        lotFilters.push('AND');
                        lotFilters.push(['item', 'anyof', itemIds]);
                    }

                    // log.debug('Lot Filters', JSON.stringify(lotFilters));

                    var lotSearch = search.create({
                        type: 'inventorynumber',
                        filters: lotFilters,
                        columns: [
                            'inventorynumber',
                            'internalid',
                            'item',
                            'location',
                            'quantityavailable'
                        ]
                    });

                    lotSearch.run().each(function (result) {

                        try {

                            var lotName = result.getValue('inventorynumber');
                            var lotInternalId = result.getValue('internalid');
                            var itemId = result.getValue('item');
                            var locationId = result.getValue('location');
                            var quantityAvailable = parseFloat(result.getValue('quantityavailable')) || 0;

                            var key = itemId + '|' + lotName + '|' + locationId;

                            lotMap[key] = {
                                internalId: lotInternalId,
                                quantityAvailable: quantityAvailable
                            };

                            log.debug('Lot Mapping', {
                                key: key,
                                lotInternalId: lotInternalId,
                                quantityAvailable: quantityAvailable
                            });

                            return true;

                        } catch (innerErr) {
                            log.error('Lot Mapping Error', getErrorMessage(innerErr));
                            return true;
                        }
                    });
                }

                // log.debug('Lot Map', lotMap);

                // =====================================
                // Process Lines
                // =====================================

                currentStep = 'Process Lines';

                var lineCount = ifRecord.getLineCount({ sublistId: 'item' });
                // log.debug('IF Line Count', lineCount);

                for (var i = 0; i < lineCount; i++) {

                    currentStep = 'Select Line ' + i;

                    ifRecord.selectLine({
                        sublistId: 'item',
                        line: i
                    });

                    var currentItem = ifRecord.getCurrentSublistValue({
                        sublistId: 'item',
                        fieldId: 'item'
                    });

                    var locationId = ifRecord.getCurrentSublistValue({
                        sublistId: 'item',
                        fieldId: 'location'
                    });

                    // log.debug('Processing Line', {
                    //     line: i,
                    //     item: currentItem,
                    //     location: locationId
                    // });

                    var jsonItem = null;

                    for (var j = 0; j < items.length; j++) {

                        var mappedItemId = itemNameToIdMap[items[j].item];

                        if (mappedItemId == currentItem) {
                            jsonItem = items[j];
                            break;
                        }
                    }

                    if (!jsonItem) {

                        // log.debug('Skipping Line', 'No matching JSON item');

                        ifRecord.setCurrentSublistValue({
                            sublistId: 'item',
                            fieldId: 'itemreceive',
                            value: false
                        });

                        ifRecord.commitLine({ sublistId: 'item' });
                        continue;
                    }

                    currentErrorItem = {
                        sku: jsonItem.item,
                        productName: itemDisplayNameMap[jsonItem.item] || jsonItem.item
                    };

                    log.debug('Current Fulfillment Item', currentErrorItem);

                    currentStep = 'Set Fulfill Flag / Quantity (line ' + i + ')';

                    ifRecord.setCurrentSublistValue({
                        sublistId: 'item',
                        fieldId: 'itemreceive',
                        value: true
                    });

                    ifRecord.setCurrentSublistValue({
                        sublistId: 'item',
                        fieldId: 'quantity',
                        value: jsonItem.quantity
                    });

                    var inventoryList = jsonItem.inventory;

                    if (inventoryList && inventoryList.length) {

                        currentStep = 'Get Inventory Detail Subrecord (line ' + i + ')';

                        var inventoryDetail = ifRecord.getCurrentSublistSubrecord({
                            sublistId: 'item',
                            fieldId: 'inventorydetail'
                        });

                        if (isNullObject(inventoryDetail)) {
                            throw 'Inventory Detail is not available for item ' + jsonItem.item +
                            ' | Location: ' + (locationId || 'EMPTY') +
                            ' | Line Qty: ' + ifRecord.getCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity' }) +
                            ' | Check that the item is lot-numbered, the SO line is still fulfillable, and the line has a location';
                        }

                        for (var k = 0; k < inventoryList.length; k++) {

                            var lotNumber = inventoryList[k].receiptinventorynumber;

                            var key = currentItem + '|' + lotNumber + '|' + locationId;

                            var lotInfo = lotMap[key];

                            if (!lotInfo) {
                                throw 'Lot not valid for item/location: ' + lotNumber;
                            }

                            var lotInternalId = lotInfo.internalId;
                            var requestedLotQuantity = parseFloat(inventoryList[k].quantity) || 0;

                            log.debug('Lot Availability Check', {
                                item: jsonItem.item,
                                lotNumber: lotNumber,
                                locationId: locationId,
                                requestedQuantity: requestedLotQuantity,
                                availableQuantity: lotInfo.quantityAvailable
                            });

                            if (requestedLotQuantity > lotInfo.quantityAvailable) {
                                throw 'Insufficient inventory for Item: ' +
                                jsonItem.item +
                                ' | Lot: ' +
                                lotNumber +
                                ' | Requested: ' +
                                requestedLotQuantity +
                                ' | Available: ' +
                                lotInfo.quantityAvailable;
                            }

                            currentStep = 'Assign Lot ' + lotNumber + ' (line ' + i + ')';

                            inventoryDetail.selectNewLine({
                                sublistId: 'inventoryassignment'
                            });

                            inventoryDetail.setCurrentSublistValue({
                                sublistId: 'inventoryassignment',
                                fieldId: 'issueinventorynumber',
                                value: lotInternalId
                            });

                            inventoryDetail.setCurrentSublistValue({
                                sublistId: 'inventoryassignment',
                                fieldId: 'quantity',
                                value: inventoryList[k].quantity
                            });

                            inventoryDetail.commitLine({
                                sublistId: 'inventoryassignment'
                            });

                            // log.debug('Inventory Assigned', lotNumber);
                        }
                    }

                    currentStep = 'Commit Item Line ' + i;

                    try {

                        log.debug('Before Item Line Commit', {
                            line: i,
                            itemInternalId: currentItem,
                            item: jsonItem.item,
                            requestedQuantity: jsonItem.quantity,
                            locationId: locationId,
                            inventory: inventoryList
                        });

                        ifRecord.commitLine({
                            sublistId: 'item'
                        });

                        log.debug('Item Line Committed Successfully', {
                            line: i,
                            item: jsonItem.item,
                            quantity: jsonItem.quantity
                        });

                    } catch (commitError) {

                        log.error('Item Fulfillment Line Commit Error', {
                            line: i,
                            itemInternalId: currentItem,
                            item: jsonItem.item,
                            requestedQuantity: jsonItem.quantity,
                            locationId: locationId,
                            inventory: inventoryList,
                            errorName: commitError.name,
                            errorMessage: getErrorMessage(commitError)
                        });

                        throw 'Unable to fulfill item ' +
                        jsonItem.item +
                        ' | Requested Qty: ' +
                        jsonItem.quantity +
                        ' | Location: ' +
                        locationId +
                        ' | Inventory: ' +
                        JSON.stringify(inventoryList) +
                        ' | NetSuite Error: ' +
                        getErrorMessage(commitError);
                    }
                }

                // =====================================
                // Save
                // =====================================

                currentStep = 'Save Item Fulfillment';

                var ifId = ifRecord.save({
                    enableSourcing: true,
                    ignoreMandatoryFields: false
                });

                // log.debug('Item Fulfillment Saved', ifId);

                context.response.write(JSON.stringify({
                    success: true,
                    fulfillmentId: ifId
                }));

            } catch (e) {

                var errorMessage = getErrorMessage(e);

                var errorDetails = {
                    salesOrder: soNumber || 'N/A',
                    sku: currentErrorItem.sku || 'N/A',
                    productName: currentErrorItem.productName || 'N/A',
                    step: currentStep,
                    errorName: e && !isNullObject(e) && e.name ? String(e.name) : 'UNKNOWN',
                    errorMessage: errorMessage
                };

                log.error({
                    title: 'Item Fulfillment Error',
                    details: JSON.stringify(errorDetails)
                });

                context.response.write(JSON.stringify({
                    success: false,
                    errors: [{
                        sku: errorDetails.sku,
                        productName: errorDetails.productName,
                        reason: errorMessage + ' [Step: ' + currentStep + ']'
                    }]
                }));
            }
        }

        return {
            onRequest: onRequest
        };

    });