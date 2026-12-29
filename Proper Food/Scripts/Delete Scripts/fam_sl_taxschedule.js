/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 */
define(['N/file', 'N/search', 'N/ui/serverWidget', 'N/log'],
    (file, search, serverWidget, log) => {

        const F_NAME = 'custpage_file_name';
        const F_ID = 'custpage_file_id';
        const F_CONTENT = 'custpage_file_content';
        const F_ACTION = 'custpage_action';
        const MAX_LEN = 99000;

     const onRequest = (context) => {
    const req = context.request;
    const p = req.parameters;
    const state = {
        fileName: p[F_NAME] || '',
        fileId: '',
        content: '',
        message: '',
        type: 'info',
        debug: []
    };

    try {
        state.debug.push('method=' + req.method);
        state.debug.push('param keys=' + Object.keys(p).join(','));

        if (req.method === 'GET') {
            if (p[F_ACTION] === 'load' && p[F_NAME]) {
                doLoad(state, p[F_NAME]);
            }
        } else {
            state.fileId = p[F_ID] || '';
            state.content = p[F_CONTENT] || '';
            state.debug.push('posted fileId=' + state.fileId);
            state.debug.push('posted content length=' + state.content.length);
            doSave(state);
        }
    } catch (e) {
        log.error('File Content Editor', e.stack || e.message || e);
        state.message = 'Error: ' + (e.name || '') + ' - ' + (e.message || e);
        state.type = 'error';
    }

    log.audit('File Content Editor debug', state.debug.join(' | '));
    context.response.writePage(buildForm(state));
};

        const doLoad = (state, identifier) => {
            const id = resolveFileId(identifier);
            if (!id) {
                state.message = 'File not found: ' + identifier;
                state.type = 'error';
                return;
            }
            const f = file.load({ id: id });
            const text = f.getContents();
            state.fileId = String(f.id);
            state.fileName = f.name;
            state.content = text;
            state.message = 'Loaded "' + f.name + '" (ID ' + f.id + ', ' + text.length + ' characters).';
            state.type = 'success';
            if (text.length > MAX_LEN) {
                state.message += ' WARNING: file is larger than the ' + MAX_LEN +
                    '-character text area limit; saving would truncate it.';
                state.type = 'warning';
            }
        };

   const normalize = (s) => String(s).replace(/\r\n/g, '\n').replace(/\r/g, '\n');



const doSave = (state) => {
    if (!state.fileId) {
        state.message = 'Load a file first.';
        state.type = 'warning';
        return;
    }
    if (state.content.length > MAX_LEN) {
        state.message = 'Content exceeds ' + MAX_LEN + ' characters. Not saved.';
        state.type = 'error';
        return;
    }

    const newContent = state.content;
    const original = file.load({ id: state.fileId });

    // Attempt 1: set contents and save
    original.contents = newContent;
    const savedId = original.save();

    let check = file.load({ id: savedId });
    let method = 'file.save()';

    // Attempt 2: overwrite via file.create (same name + folder replaces the file)
    if (normalize(check.getContents()) !== normalize(newContent)) {
        const replacement = file.create({
            name: original.name,
            fileType: original.fileType,
            contents: newContent,
            folder: original.folder,
            description: original.description,
            isOnline: original.isOnline
        });
        const newId = replacement.save();
        check = file.load({ id: newId });
        method = 'file.create() overwrite';
        state.fileId = String(newId);
    }

    const stored = check.getContents();
    const ok = normalize(stored) === normalize(newContent);

    // Always show what is actually stored in the File Cabinet
    state.content = stored;
    state.fileName = check.name;
    state.fileId = String(check.id);
    state.message = ok
        ? 'Saved "' + check.name + '" via ' + method + ' (ID ' + check.id + ', ' + stored.length + ' characters). Verified by re-reading the file.'
        : 'Save did not persist. The file still contains the old content (ID ' + check.id + ').';
    state.type = ok ? 'success' : 'error';
};

        const resolveFileId = (input) => {
            const v = String(input || '').trim();
            if (!v) return null;
            if (/^\d+$/.test(v)) return v;
            if (v.charAt(0) === '/') return String(file.load({ id: v }).id);

            const res = search.create({
                type: 'file',
                filters: [['name', 'is', v]],
                columns: ['internalid']
            }).run().getRange({ start: 0, end: 5 });

            if (!res.length) return null;
            if (res.length > 1) {
                throw new Error('Multiple files named "' + v + '". Use the internal ID or full path.');
            }
            return res[0].getValue('internalid');
        };

        const esc = (s) => String(s)
            .replace(/&/g, '&')
            .replace(/</g, '<')
            .replace(/>/g, '>');

        const buildForm = (state) => {
            const form = serverWidget.createForm({ title: 'File Cabinet Content Editor' });

            const nameFld = form.addField({
                id: F_NAME,
                type: serverWidget.FieldType.TEXT,
                label: 'File name, path , or internal IDa'
            });
            nameFld.updateDisplaySize({ height: 1, width: 70 });
            nameFld.defaultValue = state.fileName;

            const idFld = form.addField({
                id: F_ID,
                type: serverWidget.FieldType.TEXT,
                label: 'File ID'
            });
            idFld.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });
            idFld.defaultValue = state.fileId;

            const btn = form.addField({
                id: 'custpage_btns',
                type: serverWidget.FieldType.INLINEHTML,
                label: ' '
            });
            btn.defaultValue =
                '<div style="margin:6px 0">' +
                '<button type="button" id="ce_load" style="padding:6px 16px;font-weight:bold;cursor:pointer">Load File</button>' +
                '</div>' +
                '<script>(function(){' +
                'document.getElementById("ce_load").addEventListener("click",function(){' +
                'var el=document.getElementById("' + F_NAME + '")||document.getElementsByName("' + F_NAME + '")[0];' +
                'var v=el?el.value.trim():"";' +
                'if(!v){alert("Enter a file name, path, or internal ID");return;}' +
                'var cur=new URL(window.location.href);' +
                'var keep=["script","deploy","scriptid","deploymentid","compid","h","ns-at"];' +
                'var u=new URL(cur.origin+cur.pathname);' +
                'keep.forEach(function(k){if(cur.searchParams.has(k)){u.searchParams.set(k,cur.searchParams.get(k));}});' +
                'u.searchParams.set("' + F_ACTION + '","load");' +
                'u.searchParams.set("' + F_NAME + '",v);' +
                'window.onbeforeunload=null;' +
                'window.location.href=u.toString();' +
                '});})();</script>';

            if (state.message) {
                const colors = { success: '#1a7f37', error: '#c00', warning: '#b36b00', info: '#333' };
                const c = colors[state.type] || '#333';
                const msg = form.addField({
                    id: 'custpage_msg',
                    type: serverWidget.FieldType.INLINEHTML,
                    label: ' '
                });
                msg.defaultValue = '<div style="padding:8px;margin:6px 0;border-left:4px solid ' + c +
                    ';background:#f6f6f6;color:' + c + '">' + esc(state.message) + '</div>';
            }

            const content = form.addField({
                id: F_CONTENT,
                type: serverWidget.FieldType.LONGTEXT,
                label: 'File Content'
            });
            content.updateDisplaySize({ height: 35, width: 120 });
            content.defaultValue = state.content;

            form.addSubmitButton({ label: 'Save File' });
            return form;
        };

        return { onRequest };
    });