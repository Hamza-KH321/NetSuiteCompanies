/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @fileName UE || Semnox Invoice to Payemnt
 */
define(['N/record', 'N/log'], function (record, log) {

    function afterSubmit(context) {
        try {
            if (context.type !== context.UserEventType.CREATE && context.type !== context.UserEventType.EDIT) {
                return;
            }

            var invoiceId = context.newRecord.id;
            var systemValue = String(context.newRecord.getValue({ fieldId: 'custbodyvs_system' }) || '');
            var isSemnoxTransaction = context.newRecord.getValue({ fieldId: 'custbody_vs_semnox_transaction' }) === true;
            var isPaymentCreated = context.newRecord.getValue({ fieldId: 'custbody_vs_payment_created' }) === true;

            // Conditions: System = Semnox (1), Semnox Transaction checked, Payment Created not checked
            if (systemValue !== '1' || !isSemnoxTransaction || isPaymentCreated) {
                return;
            }

            var customerId = context.newRecord.getValue({ fieldId: 'entity' });
            if (!customerId) {
                return;
            }

            var invoiceDate = context.newRecord.getValue({ fieldId: 'trandate' });

            var customerRec = record.load({
                type: record.Type.CUSTOMER,
                id: customerId
            });
            var bankAccount = customerRec.getValue({ fieldId: 'custentity_vs_semnox_bank_account' });

            if (!bankAccount) {
                log.error('Semnox payment skipped', 'Customer ' + customerId + ' has no Semnox bank account. Invoice: ' + invoiceId);
                return;
            }

            var payment = record.transform({
                fromType: record.Type.INVOICE,
                fromId: invoiceId,
                toType: record.Type.CUSTOMER_PAYMENT,
                isDynamic: false
            });

            // Payment date = invoice date (transform defaults it to today)
            if (invoiceDate) {
                payment.setValue({ fieldId: 'trandate', value: invoiceDate });
            }

            // Use the Account option (not Undeposited Funds) with the customer's Semnox bank account
            payment.setValue({ fieldId: 'account', value: bankAccount });

            var paymentId = payment.save();

            // Flag the invoice so a payment is never created twice
            record.submitFields({
                type: record.Type.INVOICE,
                id: invoiceId,
                values: { custbody_vs_payment_created: true },
                options: { enableSourcing: false, ignoreMandatoryFields: true }
            });

            log.audit('Semnox payment created', 'Invoice ' + invoiceId + ' -> Payment ' + paymentId);
        } catch (e) {
            log.error('Semnox invoice to payment failed', e);
        }
    }

    return {
        afterSubmit: afterSubmit
    };
});