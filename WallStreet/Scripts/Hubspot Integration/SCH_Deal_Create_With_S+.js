/**
 * @NApiVersion 2.1
 * @NScriptType ScheduledScript
 * @fileName SCH Create Deal With S+
 */
define(['N/format', 'N/https', 'N/record', 'N/runtime', 'N/search'],
    /**
     * @param {format} format
     * @param {https} https
     * @param {record} record
     * @param {runtime} runtime
     * @param {search} search
     */
    function (format, https, record, runtime, search) {

        /**
         * Definition of the Scheduled script trigger point.
         *
         * @param {Object} scriptContext
         * @param {record} record
         * @param {string} scriptContext.type - The context in which the script is executed. It is one of the values from the scriptContext.InvocationType enum.
         * @Since 2015.2
         */
        function getHubSpotToken() {
            try {
                var token = runtime.getCurrentScript().getParameter({
                    name: 'custscript_hubspot_access_token'
                });

                if (!token) {
                    log.error('HubSpot Token Missing', 'Configure the HubSpot access token script parameter.');
                    throw new Error('HubSpot API token is missing.');
                }

                return token;
            } catch (e) {
                log.error('getHubSpotToken Error', e.name + ': ' + e.message);
                throw e;
            }
        }

        function execute(scriptContext) {

            for (var deal_index = 0; deal_index < 5; deal_index++) {
                var summary = { pass: deal_index + 1, fetched: 0, created: 0, alreadyInNS: 0, noContact: [], zeroAmount: [], failed: [] };
                //   var lastDeal = search.lookupFields({type: 'customrecord_vs_sales_integration_config',
                //   	id: '1',
                //  		columns: ['custrecord_vs_last_deal_id']
                //   }).custrecord_vs_last_deal_id;

                var cUri = 'https://api.hubapi.com/crm/v3/objects/deals/search';

                var raw = JSON.stringify({
                    "filterGroups": [
                        {
                            "filters": [

                                /*    {
                                   "propertyName": "hs_object_id",
                                   "operator": "EQ",
                                  "value": 48206876339
                                    }
                                    */
                                {
                                    "propertyName": "dealstage",
                                    "operator": "IN",
                                    "values": ["closedwon", "shipped", "180769642"]//180769642 ,"180769642"
                                },
                                {
                                    "propertyName": "closedate",
                                    "operator": "GTE",
                                    "value": "1685577601000"//"1672575623000"

                                },
                                {
                                    "propertyName": "imported_to_netsuite", // "center_name"
                                    "operator": "NEQ",//"EQ",
                                    "value": "Yes" // "Jeddah Ladies: AlRawdah"
                                }

                            ]
                        }
                    ],
                    "limit": 100,
                    "sorts": [
                        {
                            "propertyName": "hs_object_id",
                            "direction": "ASCENDING"
                        }
                    ], //"speak_1_amount","speak_2_start_date","speak_3_end_date","speak_4_level",
                    "properties": ["products", "speak_price", "speak_1_amount", "speak_2_start_date", "speak_3_end_date", "speak_4_level", "individual_corporate", "address_line_1", "building_number", "company_district", "company_postal_code", "vat_number", "company_address", "tabby_tamara_order_number", "company_address", "vat_number", "closedate", "individual_corporate", "class___netsuit_", "location", "core_course_7_class_access_type", "core_course_start_date", "core_course_end_date", "core_course_levels", "course_type", "course_duration", "hubspot_owner_id", "dealname", "amount_vat", "core_course_amount", "amount_discount", "core_course_7_product_type", "personas", "deal_s_email", "amount", "course_age_group", "center_name", "contract_number", "core_course_months ", "source_of_payment", "remarks", "payment_method", "core_course_levels", "source", "hs_analytics_source", "number_of_students"]
                });

                var APIResponse = https.post({
                    url: cUri, headers: {
                        "Content-Type": "application/json",
                        "Accept": "*/*",
                        "Authorization": "Bearer " + getHubSpotToken()
                    }, body: raw
                });

                var deals = JSON.parse(APIResponse.body).results;
                if (!deals) {
                    log.error('HubSpot deals search failed', JSON.stringify({ pass: summary.pass, code: APIResponse.code, body: String(APIResponse.body).substring(0, 500) }));
                    return;
                }
                summary.fetched = deals.length;

                try {
                    for (var i = 0; i < deals.length; i++) {

                        // reset per deal so nothing carries over from the previous deal
                        var so = null;
                        var soid = null;
                        var inv = null;
                        var sodate = null;
                        var trace = {
                            dealId: deals[i].properties.hs_object_id,
                            contract: deals[i].properties.contract_number,
                            hsCreateDate: deals[i].properties.createdate,
                            hsCloseDate: deals[i].properties.closedate,
                            step: 'start'
                        };

                        if ((deals[i].properties.core_course_amount == "" || deals[i].properties.core_course_amount == 0 || deals[i].properties.core_course_amount == null || deals[i].properties.core_course_amount == undefined) && Number(deals[i].properties.speak_1_amount == 0)) {
                            summary.zeroAmount.push(trace.dealId);
                            continue;
                        }
                        var contactAttr = new Object();

                        contactAttr.corp = deals[i].properties.individual_corporate;
                        contactAttr.add1 = (deals[i].properties.address_line_1 != null ? deals[i].properties.address_line_1 : '----');
                        contactAttr.bldng = (deals[i].properties.building_number != null ? deals[i].properties.building_number : '0000');
                        contactAttr.dist = (deals[i].properties.company_district != null ? deals[i].properties.company_district : '----');
                        contactAttr.zip = (deals[i].properties.company_postal_code != null ? deals[i].properties.company_postal_code : '0000');
                        contactAttr.vat = (deals[i].properties.vat_number != null ? deals[i].properties.vat_number : deals[i].properties.vat_number);

                        var contactId = getContactsInfo(deals[i].properties.hs_object_id, contactAttr);
                        trace.contactId = contactId;
                        if (contactAttr.newLeadId) trace.newLeadId = contactAttr.newLeadId;
                        if (contactId == 'NO CONTACT') {
                            summary.noContact.push({ deal: trace.dealId, contract: trace.contract, reason: contactAttr.error || 'no contact associated' });
                            if (runtime.getCurrentScript().getRemainingUsage() < 250 || i == deals.length - 1) {
                                record.submitFields({
                                    type: "customrecord_vs_sales_integration_config",
                                    id: "1",
                                    values: {
                                        'custrecord_vs_last_deal_id': deals[i].properties.hs_object_id
                                    }
                                })


                            }
                            continue;
                        }
                        if (findSO(deals[i].properties.hs_object_id) > 0) {
                            summary.alreadyInNS++;
                            if (runtime.getCurrentScript().getRemainingUsage() < 250 || i == deals.length - 1) {
                                record.submitFields({
                                    type: "customrecord_vs_sales_integration_config",
                                    id: "1",
                                    values: {
                                        'custrecord_vs_last_deal_id': deals[i].properties.hs_object_id
                                    }
                                })

                                if (runtime.getCurrentScript().getRemainingUsage() < 250) {
                                    logPass(summary);
                                    return;
                                }
                            }

                            continue;
                        }
                        //creating Sales Order
                        try {
                            trace.step = 'building SO';
                            var so = record.create({
                                type: record.Type.SALES_ORDER,
                                isDynamic: true
                            });
                            var discount = 0;
                            if (deals[i].properties.amount_discount != "" && deals[i].properties.amount_discount != null && deals[i].properties.amount_discount != undefined && deals[i].properties.amount_discount != 0) {
                                discount = deals[i].properties.amount_discount;
                            }
                            so.setValue({ fieldId: "entity", value: contactId });
                            so.setValue({ fieldId: 'custbody_vs_numberofstudents', value: deals[i].properties.number_of_students });
                            //so.setValue({fieldId:"subsidiary",value:2});
                            so.setValue({ fieldId: "custbody_vs_hubspot_id", value: deals[i].properties.hs_object_id });
                            so.setValue({ fieldId: "custbody_vs_dealname", value: deals[i].properties.dealname });

                            so.setValue({ fieldId: "salesrep", value: searchSalesRep(deals[i].properties.hubspot_owner_id) });

                            //****New Properties Sync*****

                            if (deals[i].properties.speak_1_amount)
                                so.setValue({ fieldId: "custbody_vs_speak_1_amount", value: deals[i].properties.speak_1_amount });

                            if (deals[i].properties.speak_price)
                                so.setValue({ fieldId: "custbody_speak_price", value: deals[i].properties.speak_price });

                            if (deals[i].properties.products)
                                so.setValue({ fieldId: "custbody_vs_products", value: deals[i].properties.products });


                            if (deals[i].properties.speak_2_start_date != "" && deals[i].properties.speak_2_start_date != null && deals[i].properties.speak_2_start_date != undefined) {
                                var date = (deals[i].properties.speak_2_start_date).split('-');
                                date = date[2] + '/' + date[1] + '/' + (Number(date[0]));
                                //d m y

                                var date = format.parse({
                                    value: date,
                                    type: format.Type.DATE
                                });

                                so.setValue({ fieldId: 'custbody_vs_speak_2_start_date', value: date });
                            }

                            if (deals[i].properties.speak_3_end_date != "" && deals[i].properties.speak_3_end_date != null && deals[i].properties.speak_3_end_date != undefined) {
                                var date = (deals[i].properties.speak_3_end_date).split('-');
                                date = date[2] + '/' + date[1] + '/' + (Number(date[0]));
                                //d m y

                                var date = format.parse({
                                    value: date,
                                    type: format.Type.DATE
                                });

                                so.setValue({ fieldId: 'custbody_vs_speak_3_end_date', value: date });
                            }

                            if (deals[i].properties.speak_4_level)
                                so.setValue({ fieldId: "custbody_vs_speak_4_level", value: deals[i].properties.speak_4_level });
                            //********New Properties END*******

                            so.setValue({ fieldId: 'custbody_vs_contract_no', value: deals[i].properties.contract_number });
                            so.setValue({ fieldId: 'custbody_vs_customervat', value: deals[i].properties.vat_number });
                            so.setValue({ fieldId: 'custbody_vs_companyaddress', value: deals[i].properties.company_address });

                            //newly added
                            so.setValue({ fieldId: 'custbody_vs_jeel_pay', value: deals[i].properties.jeel_pay });



                            so.setValue({ fieldId: 'orderstatus', value: 'B' });

                            var date = (deals[i].properties.createdate).split("T")[0].split('-');
                            var closedate = (deals[i].properties.closedate).split("T")[0].split('-');
                            date = date[2] + '/' + date[1] + '/' + (Number(date[0]));
                            closedate = closedate[2] + '/' + closedate[1] + '/' + (Number(closedate[0]));
                            //d m y

                            var closedate = format.parse({
                                value: closedate,
                                type: format.Type.DATE
                            });

                            var date = format.parse({
                                value: closedate,
                                type: format.Type.DATE
                            });

                            so.setValue({ fieldId: 'trandate', value: date });
                            var sodate = date;
                            //start date
                            if (deals[i].properties.core_course_start_date != "" && deals[i].properties.core_course_start_date != null && deals[i].properties.core_course_start_date != undefined) {
                                var date = (deals[i].properties.core_course_start_date).split('-');
                                date = date[2] + '/' + date[1] + '/' + (Number(date[0]));
                                //d m y

                                var date = format.parse({
                                    value: date,
                                    type: format.Type.DATE
                                });

                                so.setValue({ fieldId: 'custbody_vs_startdate', value: date });
                            }
                            //

                            //end date
                            if (deals[i].properties.core_course_end_date != "" && deals[i].properties.core_course_end_date != null && deals[i].properties.core_course_end_date != undefined) {
                                var date = (deals[i].properties.core_course_end_date).split('-');
                                date = date[2] + '/' + date[1] + '/' + (Number(date[0]));
                                //d m y

                                var date = format.parse({
                                    value: date,
                                    type: format.Type.DATE
                                });

                                so.setValue({ fieldId: 'custbody_vs_enddate', value: date });
                            }


                            //if(deals[i].properties.tabby_tamara_order_number !="" && deals[i].properties.tabby_tamara_order_number != null)
                            //     	so.setValue({fieldId:"custbody_vs_tabby_tamara",value: searchCenter(deals[i].properties.tabby_tamara_order_number)});


                            if (deals[i].properties.center_name != "" && deals[i].properties.center_name != null)
                                so.setValue({ fieldId: "cseg_vs_center", value: searchCenter(deals[i].properties.center_name) });

                            //new properties
                            if (deals[i].properties.individual_corporate != "" && deals[i].properties.individual_corporate != null)
                                so.setValue({ fieldId: "department", value: searchDepartment(deals[i].properties.individual_corporate) });

                            //  if(deals[i].properties.location !="" && deals[i].properties.location != null)
                            var trackingSearch = search.create({
                                type: "customrecord_cseg_vs_center",
                                filters:
                                    [
                                        ["internalid", "anyof", searchCenter(deals[i].properties.center_name)]
                                    ],
                                columns:
                                    [
                                        search.createColumn({ name: "custrecord_vs_linktolocation", label: "Link to Location" })
                                    ]
                            }).run().getRange({ start: 0, end: 1 });

                            if (trackingSearch.length > 0)
                                if (trackingSearch[0].getValue('custrecord_vs_linktolocation') != '')
                                    so.setText({ fieldId: "location", text: trackingSearch[0].getText('custrecord_vs_linktolocation') });

                            if (deals[i].properties.class___netsuit_ != "" && deals[i].properties.class___netsuit_ != null)
                                so.setValue({ fieldId: "class", value: searchClass(deals[i].properties.class___netsuit_) });
                            //end new properties

                            if (deals[i].properties.course_age_group != "" && deals[i].properties.course_age_group != null)
                                so.setValue({ fieldId: "cseg_vs_agegroup", value: searchAgeGroup(deals[i].properties.course_age_group) });

                            if (deals[i].properties.core_course_7_product_type != "" && deals[i].properties.core_course_7_product_type != null)
                                so.setValue({ fieldId: "cseg_vs_producttype", value: productType(deals[i].properties.core_course_7_product_type) });

                            //The new properties here
                            if (deals[i].properties.source != "" && deals[i].properties.source != null)
                                so.setValue({ fieldId: "cseg_vs_source", value: searchSource(deals[i].properties.source) });

                            if (deals[i].properties.hs_analytics_source != "" && deals[i].properties.hs_analytics_source != null)
                                so.setValue({ fieldId: "cseg_vs_originalsrc", value: searchOriginalSource(deals[i].properties.hs_analytics_source) });

                            so.setValue({ fieldId: "custbody_vs_cc_months", value: (deals[i].properties.core_course_months) });

                            var srcPay = 1;
                            switch (deals[i].properties.source_of_payment) {
                                case "Full": srcPay = 1; break;
                                case "Instalments": srcPay = 2; break;
                                case "Installments": srcPay = 2; break;
                                case "Installment": srcPay = 2; break;
                                case "Tabby": srcPay = 3; break;

                                default: srcPay = 0;

                            }
                            if (srcPay != 0)
                                so.setValue({ fieldId: "custbody_vs_srspayment_f", value: srcPay });

                            so.setValue({ fieldId: "memo", value: deals[i].properties.remarks });
                            so.setValue({ fieldId: "custbody_vs_cc_levels", value: Number(deals[i].properties.core_course_levels) });

                            var payMeth = 0;
                            switch (deals[i].properties.payment_method.toLowerCase()) {
                                case "cash": payMeth = 1; break;
                                case "credit": payMeth = 2; break;
                                case "mada": payMeth = 3; break;
                                case "transfer": payMeth = 4; break;
                                case "visa": payMeth = 5; break;
                                case "tabby": payMeth = 6; break;
                                case "tamara": payMeth = 7; break;
                                case "amex": payMeth = 8; break;
                                case "jeel pay": payMeth = 9; break;
                                case "mispay": payMeth = 10; break;
                                case "madfu": payMeth = 11; break;
                                case "master card": payMeth = 12; break;
                                case "emkan": payMeth = 13; break;
                                default: payMeth = 6;
                            }

                            /*
                              switch (deals[i].properties.payment_method) {
                                  case "Cash": payMeth = 1; break;
                                  case "Credit": payMeth = 2; break;
                                  case "Mada": payMeth = 3; break;
                                  case "Transfer": payMeth = 4; break;
                                  case "Visa": payMeth = 5; break;
                                  case "Tabby": payMeth = 6; break;
                                  case "tabby": payMeth = 6; break;
                                  case "tabby": payMeth = 6; break;
                                  case "Amex": payMeth = 8; break;
                                  case "AMEX": payMeth = 8; break;
                                  case "Jeel Pay": payMeth = 9; break;
                                  case "Jeel pay": payMeth = 9; break;
                                  case "jeel_pay": payMeth = 9; break;
                                  case "JEEL PAY": payMeth = 9; break;
                                case "Tamara" : payMeth = 7; break;
                                case "Mispay" :payMeth = 10; break;
                                 case "tamara" : payMeth = 7; break;
                                case "mispay" :payMeth = 10; break; 
                                  default: payMeth = 6;
                              }
                            */
                            if (payMeth != 0)
                                so.setValue({ fieldId: "custbody_vs_paymentmethod", value: payMeth });

                            var accessType = 0
                            switch (deals[i].properties.core_course_7_class_access_type) {
                                case "online": accessType = 1; break;
                                case "in-center": accessType = 2; break;
                                case "both": accessType = 3; break;
                                case "full-access-plus": accessType = 4; break;
                                case "online-plus": accessType = 5; break;
                            }

                            //here we do speak thingy
                            var totalOrder = deals[i].properties.core_course_amount; //speak_1_amount
                            var speakAmt = deals[i].properties.speak_1_amount;

                            if (Number(speakAmt) < totalOrder)
                                totalOrder = Number(totalOrder) + Number(speakAmt);
                            else {
                                if (Number(totalOrder) == 0 || Number(speakAmt) == Number(totalOrder))
                                    totalOrder = Number(speakAmt);
                            }

                            if (totalOrder == 0) {
                                summary.zeroAmount.push(trace.dealId);
                                continue;
                            }



                            //
                            if (accessType != 0)
                                so.setValue({ fieldId: "custbody_vs_accesstype", value: accessType });

                            so.selectNewLine({ sublistId: 'item' });

                            so.setCurrentSublistValue({ sublistId: 'item', fieldId: 'item', value: 206 });//Repair Cost
                            so.setCurrentSublistValue({ sublistId: 'item', fieldId: 'quantity', value: 1 });//Repair Cost
                            //so.setCurrentSublistValue({ sublistId: 'item', fieldId: 'rate', value: deals[i].properties.core_course_amount - deals[i].properties.amount_tax });//Repair Cost
                            so.setCurrentSublistValue({ sublistId: 'item', fieldId: 'rate', value: totalOrder });
                            so.setCurrentSublistValue({ sublistId: 'item', fieldId: 'amount', value: totalOrder });
                            //so.setCurrentSublistValue({ sublistId: 'item', fieldId: 'tax1amt', value: deals[i].properties.amount_vat});//newly added
                            so.commitLine({ sublistId: 'item' });

                            if (deals[i].properties.amount_discount != "" && deals[i].properties.amount_discount != null && deals[i].properties.amount_discount != undefined && deals[i].properties.amount_discount != 0) {
                                so.setValue({ fieldId: 'discountitem', value: 207 });
                                so.setValue({ fieldId: 'discountrate', value: discount * -1 });
                            }


                            soid = so.save();
                            trace.step = 'SO saved';
                            trace.soId = soid;
                            trace.soDate = fmtDate(sodate);

                            //automate invoice + payment

                            inv = record.transform({
                                fromType: record.Type.SALES_ORDER,
                                fromId: soid,
                                toType: record.Type.INVOICE,
                                isDynamic: true,
                            });
                            inv.setValue({ fieldId: 'trandate', value: sodate });
                            inv.setValue('custbody_ksa_payment_means_type_code', 5);
                            inv.setValue('custbody_ksa_supply_date', sodate);
                            trace.invId = inv.save({ ignoreMandatoryFields: true });
                            trace.step = 'invoice saved';
                            trace.invDate = fmtDate(sodate);
                            summary.created++;
                            log.audit('Deal ' + trace.dealId + ' created', JSON.stringify(trace));
                        }
                        catch (e) {
                            trace.error = e.name + ': ' + e.message;
                            summary.failed.push({ deal: trace.dealId, step: trace.step, soId: trace.soId || null, error: trace.error });
                            log.error('Deal ' + trace.dealId + ' failed at: ' + trace.step, JSON.stringify({ trace: trace, stack: String(e.stack).substring(0, 1500) }));
                        }


                        if (runtime.getCurrentScript().getRemainingUsage() < 250 || i == deals.length - 1) {
                            record.submitFields({
                                type: "customrecord_vs_sales_integration_config",
                                id: "1",
                                values: {
                                    'custrecord_vs_last_deal_id': deals[i].properties.hs_object_id
                                }
                            })

                            if (runtime.getCurrentScript().getRemainingUsage() < 250) {
                                logPass(summary);
                                return;
                            }
                        }

                    }//for i
                }
                catch (e) {
                    log.error('Pass ' + summary.pass + ' aborted' + (deals[i] ? ' at deal ' + deals[i].properties.hs_object_id : ''), e.name + ': ' + e.message + ' ' + String(e.stack).substring(0, 1500));
                }
                logPass(summary);
            }//for deal index


        }//function

        function getContactsInfo(dealId, contactAttr) {
            try {
                var cUri = 'https://api.hubapi.com/crm/v3/associations/Deals/Contacts/batch/read';

                var raw = JSON.stringify({
                    "inputs": [
                        {
                            "id": dealId
                        }
                    ]
                });

                var APIResponse = https.post({
                    url: cUri, headers: {
                        "Content-Type": "application/json",
                        "Accept": "*/*",
                        "Authorization": "Bearer " + getHubSpotToken()
                    }, body: raw
                });

                var contactID = JSON.parse(APIResponse.body).results[0].to[0].id;
                var cUri = 'https://api.hubapi.com/crm/v3/objects/contacts/search';

                var raw = JSON.stringify({
                    "filterGroups": [
                        {
                            "filters": [
                                {
                                    "propertyName": "hs_object_id",
                                    "operator": "EQ",
                                    "value": contactID
                                }
                            ]
                        }
                    ]
                });

                var APIResponse = https.post({
                    url: cUri, headers: {
                        "Content-Type": "application/json",
                        "Accept": "*/*",
                        "Authorization": "Bearer " + getHubSpotToken()
                    }, body: raw
                });

                var contactInfo = JSON.parse(APIResponse.body).results[0].properties;
                var contactNSId = searchContact(contactInfo.hs_object_id);
                if (contactNSId == -1) {
                    try {
                        var lead = record.create({ type: record.Type.LEAD, isDynamic: true });

                        if (contactAttr.corp == 'Corporate') {
                            lead.setValue({ fieldId: "isperson", value: "F" });
                            lead.setValue({ fieldId: "companyname", value: (contactInfo.firstname).substring(0, 32) + " " + (contactInfo.lastname).substring(0, 32) });

                            var subrec = lead.getCurrentSublistSubrecord({
                                sublistId: 'addressbook',
                                fieldId: 'addressbookaddress'
                            });

                            // Set body fields on the subrecord. Because the script uses 
                            // dynamic mode, you should set the country value first. The country 
                            // value determines which address form is to be used, so by setting
                            // this value first, you ensure that the values for the rest 
                            // of the form's fields will be set properly.
                            subrec.setValue({
                                fieldId: 'country',
                                value: 'SA'
                            });

                            subrec.setValue({
                                fieldId: 'city',
                                value: contactAttr.add1.substring(0, 49)
                            });

                            subrec.setValue({
                                fieldId: 'zip',
                                value: contactAttr.zip
                            });
                            subrec.setValue({
                                fieldId: 'custrecord_building',
                                value: contactAttr.bldng
                            });
                            subrec.setValue({
                                fieldId: 'custrecord_locality',
                                value: contactAttr.dist
                            });
                            subrec.setValue({
                                fieldId: 'addr1',
                                value: contactAttr.add1 + " " + contactAttr.dist + " " + contactAttr.bldng
                            });

                            // Save the sublist line.
                            lead.commitLine({
                                sublistId: 'addressbook'
                            });

                            lead.setValue({ fieldId: "custentity_ksa_buyerid", value: contactAttr.vat });
                            lead.setValue({ fieldId: "vatregnumber", value: contactAttr.vat });


                        }//If Corporate
                        else {
                            lead.setValue({ fieldId: "isperson", value: "T" });
                            lead.setValue({ fieldId: "firstname", value: (contactInfo.firstname).substring(0, 32) });
                            if (contactInfo.lastname != "" && contactInfo.lastname != null)
                                lead.setValue({ fieldId: "lastname", value: (contactInfo.lastname).substring(0, 32) });
                            else
                                lead.setValue({ fieldId: "lastname", value: ("-") });
                        }
                        lead.setValue({ fieldId: "subsidiary", value: 2 });



                        var validRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$/;

                        if (/^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/.test((contactInfo.email))) {
                            lead.setValue({ fieldId: "email", value: (contactInfo.email) });
                        }
                        lead.setValue({ fieldId: "custentity_vs_hubspot_id", value: (contactInfo.hs_object_id) });

                        var leadId = lead.save();
                        contactAttr.newLeadId = leadId;
                        return leadId;
                    }
                    catch (e) {
                        contactAttr.error = 'Create lead failed - ' + e.name + ': ' + e.message;
                    }
                }
                else
                    return contactNSId;
            }
            catch (e) {
                //creating Error Record
                var message = "Error Creating Contact";
                var NSMessage = e.message;
                contactAttr.error = e.name + ': ' + e.message;
                var deal = dealId;

                /*	var err = record.create({
                        type:'customrecord_vs_int_error'
                    });
                	
                    err.setValue({fieldId: 'name',value:'Deal Syncing Error'});
                    err.setValue({fieldId:'custrecord_vs_integration',value:dealId});
                    err.setValue({fieldId:'custrecord_vs_error_description',value:message+"\n"+NSMessage});
                    err.save();
                 */
            }
            return 'NO CONTACT';
        }

        function searchContact(id) {

            var result = (search.create({
                type: "entity",
                filters:
                    [
                        ["custentity_vs_hubspot_id", "is", id]
                    ],
                columns:
                    [
                    ]
            })).run().getRange({ start: 0, end: 1 });

            if (result.length > 0)
                return result[0].id;
            else
                return -1;

            return true;
        }

        function searchSalesRep(id) {
            var employeeSearchObj = search.create({
                type: "employee",
                filters:
                    [
                        ["custentity_vs_hubspot_sr_id", "is", id],

                    ],
                columns:
                    [
                    ]
            }).run().getRange({ start: 0, end: 1 });

            if (employeeSearchObj.length > 0)
                return employeeSearchObj[0].id;
            else {//creating sales rep

                var cUri = 'https://api.hubapi.com/crm/v3/owners/' + id;


                var APIResponse = https.get({
                    url: cUri, headers: {
                        "Content-Type": "application/json",
                        "Accept": "*/*",
                        "Authorization": "Bearer " + getHubSpotToken()
                    }, body: null
                });



                var employeeID = JSON.parse(APIResponse.body).id;
                var firstname = JSON.parse(APIResponse.body).firstName;

                var lastname = JSON.parse(APIResponse.body).lastName;
                var email = JSON.parse(APIResponse.body).email;
                var emprec = record.create({
                    type: "employee"
                });
                emprec.setValue({ fieldId: "issalesrep", value: true });
                emprec.setValue({ fieldId: "subsidiary", value: 2 });
                emprec.setValue({ fieldId: "firstname", value: firstname });
                emprec.setValue({ fieldId: "lastname", value: lastname });
                emprec.setValue({ fieldId: "custentity_vs_hubspot_sr_id", value: employeeID });
                emprec.setValue({ fieldId: "email", value: email });

                return emprec.save();
            }//else

        }//function

        //new properties functions
        function searchClass(center) {

            var trackingSearch = search.create({
                type: "classification",
                filters:
                    [
                        ["name", "is", center]
                    ],
                columns:
                    [
                    ]
            });

            var trackingResult = trackingSearch.run().getRange({ start: 0, end: 1 });

            if (trackingResult.length < 1) {

                var trackNum = record.create({
                    type: 'classification',
                    isDynamic: true
                });
                trackNum.setValue({ fieldId: 'name', value: center });
                trackNum.setValue({ fieldId: "subsidiary", value: 2 });
                return trackNum.save();
            }
            else
                return trackingResult[0].id;
        }

        function searchDepartment(center) {

            var trackingSearch = search.create({
                type: "department",
                filters:
                    [
                        ["name", "is", center]
                    ],
                columns:
                    [
                    ]
            });

            var trackingResult = trackingSearch.run().getRange({ start: 0, end: 1 });

            if (trackingResult.length < 1) {

                var trackNum = record.create({
                    type: 'department',
                    isDynamic: true
                });
                trackNum.setValue({ fieldId: 'name', value: center });
                trackNum.setValue({ fieldId: "subsidiary", value: 2 });
                return trackNum.save();
            }
            else
                return trackingResult[0].id;
        }

        function searchLocation(center) {
            var trackingSearch = search.create({
                type: "customrecord_cseg_vs_center",
                filters:
                    [
                        ["name", "is", center]
                    ],
                columns:
                    [
                        search.createColumn({ name: "custrecord_vs_linktolocation", label: "Link to Location" })
                    ]
            });

            var trackingResult = trackingSearch.run().getRange({ start: 0, end: 1 });

            if (trackingResult.length < 1) {



                return "";
            }
            else
                return trackingResult[0].getValue('custrecord_vs_linktolocation');
            /*var trackingSearch = search.create({
                type: "location",
                filters:
                [
                   ["name","is",center]
                ],
                columns:
                [
                ]
             });
 	
     var trackingResult = trackingSearch.run().getRange({start:0,end:1});
      
          if(trackingResult.length<1){
              
              var trackNum = record.create({
                  type:'location',
                  isDynamic: true
              });
              trackNum.setValue({fieldId:'name',value:center});
              trackNum.setValue({fieldId:'subsidiary',value:2});
             return trackNum.save();
          }
     else
       return trackingResult[0].id;*/
        }
        //end new properties functions

        function searchCenter(center) {

            var trackingSearch = search.create({
                type: "customrecord_cseg_vs_center",
                filters:
                    [
                        ["name", "is", center]
                    ],
                columns:
                    [
                        search.createColumn({ name: "custrecord_vs_linktolocation", label: "Link to Location" })
                    ]
            });

            var trackingResult = trackingSearch.run().getRange({ start: 0, end: 1 });

            if (trackingResult.length < 1) {

                var trackNum = record.create({
                    type: 'customrecord_cseg_vs_center',
                    isDynamic: true
                });
                trackNum.setValue({ fieldId: 'name', value: center });
                //trackNum.setValue({fieldId:"subsidiary",value:2});
                return trackNum.save();
            }
            else
                return trackingResult[0].id;
        }

        function searchAgeGroup(center) {

            var trackingSearch = search.create({
                type: "customrecord_cseg_vs_agegroup",
                filters:
                    [
                        ["name", "is", center]
                    ],
                columns:
                    [
                    ]
            });

            var trackingResult = trackingSearch.run().getRange({ start: 0, end: 1 });

            if (trackingResult.length < 1) {

                var trackNum = record.create({
                    type: 'customrecord_cseg_vs_agegroup',
                    isDynamic: true
                });
                trackNum.setValue({ fieldId: 'name', value: center });

                return trackNum.save();
            }
            else
                return trackingResult[0].id;
        }

        //new property
        function searchOriginalSource(center) {

            var trackingSearch = search.create({
                type: "customrecord_cseg_vs_originalsrc",
                filters:
                    [
                        ["name", "is", center]
                    ],
                columns:
                    [
                    ]
            });

            var trackingResult = trackingSearch.run().getRange({ start: 0, end: 1 });

            if (trackingResult.length < 1) {

                var trackNum = record.create({
                    type: 'customrecord_cseg_vs_originalsrc',
                    isDynamic: true
                });
                trackNum.setValue({ fieldId: 'name', value: center });

                return trackNum.save();
            }
            else
                return trackingResult[0].id;
        }

        //new property
        function searchSource(center) {

            var trackingSearch = search.create({
                type: "customrecord_cseg_vs_source",
                filters:
                    [
                        ["name", "is", center]
                    ],
                columns:
                    [
                    ]
            });

            var trackingResult = trackingSearch.run().getRange({ start: 0, end: 1 });

            if (trackingResult.length < 1) {

                var trackNum = record.create({
                    type: 'customrecord_cseg_vs_source',
                    isDynamic: true
                });
                trackNum.setValue({ fieldId: 'name', value: center });

                return trackNum.save();
            }
            else
                return trackingResult[0].id;
        }

        function productType(center) {

            var trackingSearch = search.create({
                type: "customrecord_cseg_vs_producttype",
                filters:
                    [
                        ["name", "is", center]
                    ],
                columns:
                    [
                    ]
            });

            var trackingResult = trackingSearch.run().getRange({ start: 0, end: 1 });

            if (trackingResult.length < 1) {

                var trackNum = record.create({
                    type: 'customrecord_cseg_vs_producttype',
                    isDynamic: true
                });
                trackNum.setValue({ fieldId: 'name', value: center });

                return trackNum.save();
            }
            else
                return trackingResult[0].id;
        }

        function findSO(SO) {
            return search.create({
                type: "salesorder",
                filters:
                    [
                        ["type", "anyof", "SalesOrd"],
                        "AND",
                        ["mainline", "is", "T"],
                        "AND",
                        ["custbody_vs_hubspot_id", "is", SO]
                    ],
                columns: [

                ]
            }).run().getRange({ start: 0, end: 1 }).length;

        }

        function fmtDate(d) {
            return d ? format.format({ value: d, type: format.Type.DATE }) : null;
        }

        function logPass(summary) {
            summary.remainingUsage = runtime.getCurrentScript().getRemainingUsage();
            log.audit('Pass ' + summary.pass + ' summary', JSON.stringify(summary));
        }

        return {
            execute: execute
        };

    });
