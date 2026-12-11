jQuery(document).ready(function () {
    jQuery('#series_list').change(function () {
        var seriesId = jQuery(this).val();
        var host = window.location.origin;
        if (seriesId) {
            jQuery.ajax({
                type: "POST",
                url: host + "/veto/get-season-list",
                data: {series_id: seriesId},
                cache: false,
                success: function (result) {
                    jQuery('#season_list').html(result);
                },
                error: function (xhr) {
                    console.log(xhr.responseText);
                }
            });

        } else {
            jQuery('#season_list').html('<option value="">Select Season</option>');
        }
    });
    
     jQuery('#status_id').change(function () {
        var status_id = jQuery('#status_id').val();
        var currentqueryStr = window.location.search.substring(1);
        currentqueryStr = removeParameter('status', currentqueryStr);
        currentqueryStr = removeParameter('pageLimit', currentqueryStr);
        var currentUrl = window.location.protocol + '//' + window.location.host + window.location.pathname;

        var queryVars = {
            status: status
        };
        var new_url = appendQueryString(currentUrl, queryVars);
        window.location.href = new_url;
    });
});