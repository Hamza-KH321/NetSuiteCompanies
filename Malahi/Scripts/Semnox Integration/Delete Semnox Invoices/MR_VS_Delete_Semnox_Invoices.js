/**
 * @NApiVersion 2.1
 * @NScriptType MapReduceScript
 * @fileName MR || Delete Semnox Invoices
 */

define(['N/search', 'N/record', 'N/runtime', 'N/log'],
    function (search, record, runtime, log) {

        function getInputData() {
            try {

                log.debug('getInputData', 'Start');

                var script = runtime.getCurrentScript();

                var fromDate = script.getParameter({ name: 'custscript_vs_from_date_2' });
                var toDate = script.getParameter({ name: 'custscript_vs_to_date_2' });

                log.debug('Params', {
                    fromDate: fromDate,
                    toDate: toDate
                });

                if (!fromDate || !toDate) {
                    throw new Error('Missing parameters');
                }

                var searchObj = search.create({
                    type: "invoice",
                    settings: [{ name: "consolidationtype", value: "ACCTTYPE" }],
                    filters: [
                        ["type", "anyof", "CustInvc"],
                        "AND",
                        ["mainline", "is", "T"],
                        "AND",
                        ["trandate", "within", fromDate, toDate],
                        "AND",
                        ["custbody_vs_semnox_transaction", "is", "T"]
                    ],
                    columns: ["internalid"]
                });

                var count = searchObj.runPaged().count;
                log.debug('TOTAL FOUND', count);

                return searchObj;

            } catch (e) {
                log.error('getInputData Error', e);
                return [];
            }
        }

        // Returns distinct internal IDs of customer payments applied to the given invoice
        function getPaymentsForInvoice(invoiceId) {
            var paymentIds = [];

            search.create({
                type: search.Type.CUSTOMER_PAYMENT,
                filters: [
                    ["type", "anyof", "CustPymt"],
                    "AND",
                    ["appliedtotransaction", "anyof", invoiceId]
                ],
                columns: ["internalid"]
            }).run().each(function (res) {
                var pid = String(res.id);
                if (paymentIds.indexOf(pid) === -1) {
                    paymentIds.push(pid);
                }
                return true;
            });

            return paymentIds;
        }

        // Returns distinct transaction IDs the payment is applied to
        function getAppliedTransactions(paymentId) {
            var appliedIds = [];

            search.create({
                type: search.Type.CUSTOMER_PAYMENT,
                filters: [
                    ["internalid", "anyof", paymentId],
                    "AND",
                    ["mainline", "is", "F"],
                    "AND",
                    ["appliedtotransaction", "noneof", "@NONE@"]
                ],
                columns: ["appliedtotransaction"]
            }).run().each(function (res) {
                var tid = String(res.getValue({ name: 'appliedtotransaction' }));
                if (tid && appliedIds.indexOf(tid) === -1) {
                    appliedIds.push(tid);
                }
                return true;
            });

            return appliedIds;
        }

        function map(context) {
            var id;
            try {

                var result = JSON.parse(context.value);
                id = String(result.id);

                log.debug('DELETE_INVOICE', id);

                var paymentIds = getPaymentsForInvoice(id);

                // Make sure every related payment belongs to this invoice only
                for (var i = 0; i < paymentIds.length; i++) {
                    var applied = getAppliedTransactions(paymentIds[i]);
                    var otherDocs = applied.filter(function (tid) {
                        return tid !== id;
                    });

                    if (otherDocs.length > 0) {
                        log.error('SKIPPED INVOICE', 'Invoice ' + id + ' - Payment ' + paymentIds[i] +
                            ' is also applied to: ' + otherDocs.join(', '));
                        return;
                    }
                }

                // Delete the related payments first
                for (var j = 0; j < paymentIds.length; j++) {
                    record.delete({
                        type: record.Type.CUSTOMER_PAYMENT,
                        id: paymentIds[j]
                    });
                    log.audit('DELETED PAYMENT', 'Payment ' + paymentIds[j] + ' (Invoice ' + id + ')');
                }

                // Then delete the invoice
                record.delete({
                    type: record.Type.INVOICE,
                    id: id
                });

                log.audit('DELETED', id);

            } catch (e) {
                log.error('MAP ERROR', 'Invoice ' + id + ': ' + (e.message || e));
            }
        }

        return {
            getInputData: getInputData,
            map: map
        };
    });