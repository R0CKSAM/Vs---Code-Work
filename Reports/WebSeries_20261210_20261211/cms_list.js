jQuery(document).ready(function () {
    jQuery('#season_list').change(function () {
        var series_id = jQuery('#series_list').val();
        var season_id = jQuery('#season_list').val();

        var currentqueryStr = window.location.search.substring(1);
        currentqueryStr = removeParameter('srid', currentqueryStr);
        currentqueryStr = removeParameter('sid', currentqueryStr);
        currentqueryStr = removeParameter('pageLimit', currentqueryStr);
        var currentUrl = window.location.protocol + '//' + window.location.host + window.location.pathname;

        var queryVars = {
            srid: series_id,
            sid: season_id
        };
        var new_url = appendQueryString(currentUrl, queryVars);
        window.location.href = new_url;
    });
});

function appendQueryString(url, queryVars) {
    var firstSeperator = (url.indexOf('?') == -1 ? '?' : '&');
    var queryStringParts = new Array();
    for (var key in queryVars) {
        queryStringParts.push(key + '=' + queryVars[key]);
    }
    var queryString = queryStringParts.join('&');
    return url + firstSeperator + queryString;
}

function removeParameter(parameter, queryUrl) {
    //Get Query String from url
    fullQString = queryUrl;
    paramCount = 0;
    queryStringComplete = "?";

    if (fullQString.length > 0)
    {
        //Split Query String into separate parameters
        paramArray = fullQString.split("&");

        //Loop through params, check if parameter exists.
        for (i = 0; i < paramArray.length; i++)
        {
            currentParameter = paramArray[i].split("=");
            if (currentParameter[0] == parameter) //Parameter already exists in current url
            {
                //don't include existing (will be appended to end of url)
            } else //Existing unrelated parameter
            {
                if (paramCount > 0)
                    queryStringComplete = queryStringComplete + "&";
                queryStringComplete = queryStringComplete + paramArray[i];
                paramCount++;
            }
        }
    }
    return queryStringComplete;
}