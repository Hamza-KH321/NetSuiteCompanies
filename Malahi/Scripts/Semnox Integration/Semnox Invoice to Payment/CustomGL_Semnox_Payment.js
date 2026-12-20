/**
 * @NApiVersion 2.1
 * @NScriptType customglplugin
 * @fileName CustomGL_Customer_Payment_Semnox.js
 */
define(['N/log'], function (log) {

    function customizeGlImpact(context) {
        var SEMNOX_CUSTOMER_ID = '891';
        var DEBIT_ACCOUNT_ID = 356;
        var MEMO = 'Custom GL';

        try {
            var transactionRecord = context.transactionRecord;
            var customLines = context.customLines;

            var customer = String(transactionRecord.getValue({ fieldId: 'customer' }) || '');
            if (customer !== SEMNOX_CUSTOMER_ID) {
                return;
            }

            var bankAccount = parseInt(transactionRecord.getValue({ fieldId: 'account' }), 10);
            var payment = parseFloat(transactionRecord.getValue({ fieldId: 'payment' })) || 0;
            var exchangeRate = parseFloat(transactionRecord.getValue({ fieldId: 'exchangerate' })) || 1;
            var amount = Math.round(payment * exchangeRate * 100) / 100;

            log.debug('Custom GL', 'Bank account: ' + bankAccount + ', Amount: ' + amount);

            if (!bankAccount || amount <= 0) {
                return;
            }

            // Credit line: bank account selected on the payment
            var creditLine = customLines.addNewLine();
            creditLine.accountId = bankAccount;
            creditLine.creditAmount = amount;
            creditLine.memo = MEMO;

            // Debit line: 41014 Revenue - Difference in cards
            var debitLine = customLines.addNewLine();
            debitLine.accountId = DEBIT_ACCOUNT_ID;
            debitLine.debitAmount = amount;
            debitLine.memo = MEMO;
        } catch (e) {
            log.error('Custom GL Impact Error', e.message);
        }
    }

    return {
        customizeGlImpact: customizeGlImpact
    };
});